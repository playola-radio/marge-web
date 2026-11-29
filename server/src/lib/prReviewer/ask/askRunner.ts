import { randomUUID } from "node:crypto";
import type { Sequelize, Transaction } from "sequelize";
import { redact, type GitCache } from "../gitCache.js";
import type { GitHubSource } from "../github.js";
import { ANSWER_MAX_TOKENS } from "../llm/anthropicClient.js";
import {
  LlmRequestError,
  type LlmClient,
  type TokenUsage,
} from "../llm/LlmClient.js";
import type { ChaptersDocument } from "../pipeline/schema.js";
import { LeaseLostError } from "../runner.js";
import { RepoLookups } from "./lookups.js";
import {
  ASK_PROMPT_VERSION,
  buildAskPrompt,
  systemPromptFor,
  type PromptMessage,
  type ThreadAnchor,
} from "./prompt.js";
import {
  ANSWER_LOOP_TOOL,
  describeLookup,
  LOOKUP_TOOLS,
  parseLookup,
  runLookup,
  type Lookup,
} from "./tools.js";

/**
 * The in-process ask worker (design 004), the same pattern as 003's runner:
 * `pr_reviewer_threads` rows are the queue. A worker claims a `queued` thread
 * (or an `asking` one whose lease expired, within the attempt budget) by
 * minting a fresh `lease_token`; every later write — heartbeat, activity,
 * answer, failure — is fenced on that token, so a stalled worker whose
 * thread was reclaimed can never write over the new claimant. Up to
 * `concurrency` answers run at once.
 */

export const ASK_CONCURRENCY = 4;
export const ASK_LEASE_MS = 45_000;
export const ASK_POLL_MS = 1_000;
export const ASK_MAX_ATTEMPTS = 2;
/** An answer's whole budget, model turns and lookups together. */
export const ANSWER_TIMEOUT_MS = 3 * 60_000;
/** Lease checkouts and blob fetches for lookups. */
const CHECKOUT_TIMEOUT_MS = 30_000;

export const FAILURE = {
  interrupted: "The answer was interrupted. Ask again.",
  timeout: "The model didn't answer in time.",
  tooLong: "This thread is too long — ask a new question.",
  noAnswer: "The model didn't give an answer.",
  unreachable: "The model couldn't be reached.",
} as const;

export interface AskClaim {
  threadId: string;
  runId: string;
  userEmail: string;
  anchor: ThreadAnchor;
  attempt: number;
  leaseToken: string;
}

interface ThreadRecord {
  id: string;
  run_id: string;
  user_email: string;
  anchor: ThreadAnchor;
  attempt: number;
  lease_token: string;
}

export interface AskContext {
  org: string;
  repo: string;
  prNumber: number;
  headSha: string;
  baseSha: string;
  document: ChaptersDocument;
  messages: PromptMessage[];
}

const stripNul = (s: string) => s.split("\0").join("");

export class AskStore {
  constructor(
    private readonly sequelize: Sequelize,
    private readonly leaseMs = ASK_LEASE_MS,
  ) {}

  private async rows<T>(
    sql: string,
    bind: Record<string, unknown>,
    transaction?: Transaction,
  ): Promise<T[]> {
    const [rows] = await this.sequelize.query(sql, { bind, transaction });
    return rows as T[];
  }

  /** Claims the longest-waiting thread: queued, or asking with an expired lease and attempts left. */
  async claimNext(maxAttempts: number): Promise<AskClaim | null> {
    const [row] = await this.rows<ThreadRecord>(
      `UPDATE pr_reviewer_threads t
          SET status = 'asking', lease_token = $token,
              lease_expires_at = now() + $leaseMs * interval '1 millisecond',
              attempt = t.attempt + 1, activity = NULL, updated_at = now()
        WHERE t.id = (
          SELECT id FROM pr_reviewer_threads
           WHERE (status = 'queued'
                  OR (status = 'asking' AND lease_expires_at < now()))
             AND attempt < $maxAttempts
           ORDER BY updated_at, id
           LIMIT 1
           FOR UPDATE SKIP LOCKED)
       RETURNING t.*`,
      { token: randomUUID(), leaseMs: this.leaseMs, maxAttempts },
    );
    if (!row) return null;
    return {
      threadId: row.id,
      runId: row.run_id,
      userEmail: row.user_email,
      anchor: row.anchor,
      attempt: row.attempt,
      leaseToken: row.lease_token,
    };
  }

  /** Fails threads whose workers died on every attempt. */
  async failExhausted(maxAttempts: number): Promise<void> {
    await this.rows(
      `UPDATE pr_reviewer_threads
          SET status = 'failed', failure = $failure, activity = NULL,
              lease_token = NULL, lease_expires_at = NULL, updated_at = now()
        WHERE status = 'asking' AND lease_expires_at < now()
          AND attempt >= $maxAttempts`,
      { maxAttempts, failure: FAILURE.interrupted },
    );
  }

  /** The run, its document and the conversation the answer is for. */
  async load(claim: AskClaim): Promise<AskContext> {
    const [row] = await this.rows<{
      org: string;
      repo: string;
      pr_number: number;
      head_sha: string;
      base_sha: string;
      document: ChaptersDocument;
    }>(
      `SELECT r.org, r.repo, r.pr_number, r.head_sha, r.base_sha, d.document
         FROM pr_reviewer_runs r
         JOIN pr_reviewer_documents d ON d.run_id = r.id
        WHERE r.id = $runId`,
      { runId: claim.runId },
    );
    if (!row) throw new Error(`Run ${claim.runId} has no document`);
    const messages = await this.rows<PromptMessage>(
      `SELECT role, body FROM pr_reviewer_thread_messages
        WHERE thread_id = $threadId ORDER BY seq`,
      { threadId: claim.threadId },
    );
    return {
      org: row.org,
      repo: row.repo,
      prNumber: row.pr_number,
      headSha: row.head_sha,
      baseSha: row.base_sha,
      document: row.document,
      messages,
    };
  }

  private async fenced(
    claim: AskClaim,
    set: string,
    bind: Record<string, unknown> = {},
    transaction?: Transaction,
  ): Promise<boolean> {
    const rows = await this.rows<{ id: string }>(
      `UPDATE pr_reviewer_threads SET ${set}, updated_at = now()
        WHERE id = $id AND lease_token = $token AND status = 'asking'
       RETURNING id`,
      { ...bind, id: claim.threadId, token: claim.leaseToken },
      transaction,
    );
    return rows.length === 1;
  }

  heartbeat(claim: AskClaim): Promise<boolean> {
    return this.fenced(
      claim,
      `lease_expires_at = now() + $leaseMs * interval '1 millisecond'`,
      { leaseMs: this.leaseMs },
    );
  }

  setActivity(claim: AskClaim, activity: string): Promise<boolean> {
    return this.fenced(claim, `activity = $activity`, { activity });
  }

  fail(claim: AskClaim, failure: string): Promise<boolean> {
    return this.fenced(
      claim,
      `status = 'failed', failure = $failure, activity = NULL,
       lease_token = NULL, lease_expires_at = NULL`,
      { failure },
    );
  }

  /** In one transaction: the assistant message and `answered`. False (nothing written) when the claim is gone. */
  async answer(
    claim: AskClaim,
    body: string,
    lookups: Lookup[],
    model: string,
  ): Promise<boolean> {
    try {
      await this.sequelize.transaction(async (transaction) => {
        const current = await this.fenced(
          claim,
          `status = 'answered', activity = NULL, failure = NULL,
           lease_token = NULL, lease_expires_at = NULL`,
          {},
          transaction,
        );
        if (!current) throw new LeaseLostError();
        await this.rows(
          `INSERT INTO pr_reviewer_thread_messages
             (thread_id, seq, role, body, lookups, model, created_at)
           SELECT $threadId, coalesce(max(seq), 0) + 1, 'assistant', $body,
                  $lookups::jsonb, $model, now()
             FROM pr_reviewer_thread_messages WHERE thread_id = $threadId`,
          {
            threadId: claim.threadId,
            body: stripNul(body),
            lookups: JSON.stringify(lookups),
            model,
          },
          transaction,
        );
      });
      return true;
    } catch (err) {
      if (err instanceof LeaseLostError) return false;
      throw err;
    }
  }
}

/** The model finished without an answer or any text. */
class NoAnswerError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "NoAnswerError";
  }
}

export interface AskRunnerOptions {
  store: AskStore;
  llm: LlmClient;
  gitCache: GitCache;
  github: Pick<
    GitHubSource,
    "installationToken" | "repoSizeKb" | "compareCommits" | "remoteUrl"
  >;
  concurrency?: number;
  leaseMs?: number;
  pollMs?: number;
  maxAttempts?: number;
  answerTimeoutMs?: number;
  log?: (message: string) => void;
}

export class AskRunner {
  private readonly store: AskStore;
  private readonly llm: LlmClient;
  private readonly gitCache: GitCache;
  private readonly github: AskRunnerOptions["github"];
  private readonly concurrency: number;
  private readonly leaseMs: number;
  private readonly pollMs: number;
  private readonly maxAttempts: number;
  private readonly answerTimeoutMs: number;
  private readonly log: (message: string) => void;
  private readonly active = new Set<Promise<void>>();
  private loop: Promise<void> | null = null;
  private stopped = true;
  private stopping = new AbortController();
  private timer: NodeJS.Timeout | null = null;
  private wakeUp: (() => void) | null = null;

  constructor(options: AskRunnerOptions) {
    this.store = options.store;
    this.llm = options.llm;
    this.gitCache = options.gitCache;
    this.github = options.github;
    this.concurrency = options.concurrency ?? ASK_CONCURRENCY;
    this.leaseMs = options.leaseMs ?? ASK_LEASE_MS;
    this.pollMs = options.pollMs ?? ASK_POLL_MS;
    this.maxAttempts = options.maxAttempts ?? ASK_MAX_ATTEMPTS;
    this.answerTimeoutMs = options.answerTimeoutMs ?? ANSWER_TIMEOUT_MS;
    this.log = options.log ?? ((m) => console.log(m));
  }

  /** Answers in flight now. */
  get answering(): number {
    return this.active.size;
  }

  /** Claims threads into free slots until stopped. */
  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.stopping = new AbortController();
    this.loop = (async () => {
      while (!this.stopped) {
        let claimed = false;
        if (this.active.size < this.concurrency) {
          try {
            await this.store.failExhausted(this.maxAttempts);
            const claim = await this.store.claimNext(this.maxAttempts);
            if (claim && this.stopped) {
              // Claimed while stopping: leave it to expire and be reclaimed.
            } else if (claim) {
              claimed = true;
              const run: Promise<void> = this.answer(claim).finally(() => {
                this.active.delete(run);
                this.wake();
              });
              this.active.add(run);
            }
          } catch (err) {
            this.log(
              `pr_reviewer_ask_runner_error ${redact((err as Error)?.message ?? String(err))}`,
            );
          }
        }
        if (!claimed && !this.stopped)
          await new Promise<void>((resolve) => {
            this.wakeUp = resolve;
            this.timer = setTimeout(resolve, this.pollMs);
          });
      }
      await Promise.allSettled([...this.active]);
    })();
  }

  /** Checks the queue now (a question was just asked, or a slot freed). */
  wake(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const wakeUp = this.wakeUp;
    this.wakeUp = null;
    wakeUp?.();
  }

  /**
   * Stops claiming and abandons answers in flight without writing: their
   * leases expire and another worker (after a redeploy) picks them up.
   */
  async stop(): Promise<void> {
    this.stopped = true;
    this.stopping.abort(new Error("The ask runner is stopping"));
    this.wake();
    await this.loop;
  }

  private async answer(claim: AskClaim): Promise<void> {
    const started = Date.now();
    const deadline = new AbortController();
    const timer = setTimeout(
      () => deadline.abort(new Error("The answer ran out of time")),
      this.answerTimeoutMs,
    );
    const signal = AbortSignal.any([deadline.signal, this.stopping.signal]);
    let lost = false;
    const heartbeat = setInterval(
      () => {
        this.store
          .heartbeat(claim)
          .then((ok) => {
            if (!ok) lost = true;
          })
          .catch(() => undefined); // a missed beat only shortens the lease
      },
      Math.max(10, Math.floor(this.leaseMs / 3)),
    );
    const lookups: Lookup[] = [];
    let turns = 0;
    let usage: TokenUsage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheCreationInputTokens: 0,
      cacheReadInputTokens: 0,
    };
    let status = "answered";
    let repo: RepoLookups | null = null;
    try {
      const ctx = await this.store.load(claim);
      const { org, repo: name, prNumber, headSha, baseSha } = ctx;
      const token = () => this.github.installationToken(org, name);
      repo = new RepoLookups({
        git: this.gitCache.git,
        headSha,
        baseSha,
        auth: token,
        signal,
        checkout: () =>
          this.gitCache.checkout(
            {
              org,
              repo: name,
              prNumber,
              headSha,
              baseSha,
              remoteUrl: this.github.remoteUrl(org, name),
              token,
              repoSizeKb: () => this.github.repoSizeKb(org, name),
              prCommits: () =>
                this.github.compareCommits(org, name, baseSha, headSha),
            },
            { timeoutMs: CHECKOUT_TIMEOUT_MS, signal },
          ),
      });
      const lookupRepo = repo;
      const res = await this.llm.toolLoop({
        system: systemPromptFor(claim.anchor),
        user: buildAskPrompt(ctx.document, claim.anchor, ctx.messages),
        lookupTools: LOOKUP_TOOLS,
        answerTool: ANSWER_LOOP_TOOL,
        maxTokens: ANSWER_MAX_TOKENS,
        signal,
        runTool: async (toolName, input) => {
          if (lost) throw new LeaseLostError();
          const call = parseLookup(toolName, input);
          if (!call)
            return {
              content: `That isn't valid input for ${toolName}.`,
              isError: true,
            };
          if (!(await this.store.setActivity(claim, describeLookup(call)))) {
            lost = true;
            throw new LeaseLostError();
          }
          const { result, ran } = await runLookup(lookupRepo, call);
          if (ran) lookups.push(ran);
          return result;
        },
      });
      turns = res.turns;
      usage = res.usage;
      const body = stripNul(
        res.ok
          ? res.value.answer
          : res.stopReason !== "max_tokens"
            ? res.text
            : "",
      ).trim();
      if (!body)
        throw new NoAnswerError(
          res.ok
            ? "The answer was empty"
            : `${res.error} (stop reason ${res.stopReason})`,
        );
      if (lost) throw new LeaseLostError();
      if (!(await this.store.answer(claim, body, lookups, this.llm.model)))
        throw new LeaseLostError();
    } catch (err) {
      if (err instanceof LeaseLostError || lost) {
        status = "lease_lost";
        this.log(`pr_reviewer_ask_lease_lost ${claim.threadId}`);
        return;
      }
      if (this.stopping.signal.aborted && !deadline.signal.aborted) {
        status = "abandoned";
        return;
      }
      status = "failed";
      const failure = deadline.signal.aborted
        ? FAILURE.timeout
        : err instanceof LlmRequestError && err.code === "prompt_too_long"
          ? FAILURE.tooLong
          : err instanceof NoAnswerError
            ? FAILURE.noAnswer
            : FAILURE.unreachable;
      const wrote = await this.store.fail(claim, failure).catch(() => false);
      const message =
        err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      this.log(
        `pr_reviewer_ask_failed ${claim.threadId} ${redact(message)}` +
          (wrote ? "" : " (claim lost)"),
      );
    } finally {
      clearTimeout(timer);
      clearInterval(heartbeat);
      await repo?.release();
      this.log(
        `pr_reviewer_ask ${JSON.stringify({
          user_email: claim.userEmail,
          run_id: claim.runId,
          thread_id: claim.threadId,
          model: this.llm.model,
          ask_prompt_version: ASK_PROMPT_VERSION,
          status,
          turns,
          lookups: lookups.length,
          input_tokens: usage.inputTokens,
          output_tokens: usage.outputTokens,
          cache_creation_input_tokens: usage.cacheCreationInputTokens,
          cache_read_input_tokens: usage.cacheReadInputTokens,
          duration_ms: Date.now() - started,
        })}`,
      );
    }
  }
}
