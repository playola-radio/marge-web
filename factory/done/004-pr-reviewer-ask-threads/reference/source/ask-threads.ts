import { randomUUID } from "node:crypto";
import { z } from "zod";
import { summarizeZodIssues } from "../llm/issues";
import type { LlmClient } from "../llm/types";
import { PROMPT_VERSION } from "../pipeline/version";
import type { ChaptersFile } from "../schema/chapters";
import type { AskRequest, FollowUpRequest, Lookup, PrComments, Thread, ThreadMessage } from "../shared/api";
import { AnchorSchema, PrThreadId } from "../schema/requests";
import { isLineThread } from "../shared/threads";
import { UserError, errorMessage } from "../util/errors";
import { readJsonOrNull, writeJson } from "../util/json";
import { RepoLookups } from "./lookups";
import {
  ANSWER_TOOL,
  ASK_PROMPT_VERSION,
  AnswerSchema,
  anchorError,
  renderAskPrompt,
  renderGeneralPrompt,
} from "./prompt";
import { LOOKUP_TOOLS, describeLookup, parseLookup, runLookup } from "./tools";


const LookupSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("read"), path: z.string(), ref: z.enum(["head", "base"]), start: z.number(), end: z.number() }),
  z.object({ kind: z.literal("search"), pattern: z.string(), path: z.string().optional() }),
  z.object({ kind: z.literal("list"), path: z.string() }),
]) satisfies z.ZodType<Lookup>;
const MessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  at: z.string(),
  model: z.string().optional(),
  prompt: z
    .object({ version: z.string(), askVersion: z.string().optional(), templates: z.record(z.string(), z.string()) })
    .optional(),
  durationMs: z.number().optional(),
  lookups: z.array(LookupSchema).optional(),
});
const ThreadSchema = z.object({
  id: z.string(),
  anchor: AnchorSchema.optional(),
  messages: z.array(MessageSchema),
  status: z.enum(["asking", "answered", "failed"]),
  error: z.string().optional(),
  createdAt: z.string(),
  prThread: PrThreadId.optional(),
});
const ThreadsFileSchema = z.object({ version: z.literal(1), threads: z.array(ThreadSchema) });

/** A request the store refuses; `status` is the HTTP status the server answers with. */
export class AskError extends UserError {
  constructor(
    readonly status: 400 | 404 | 409 | 502,
    message: string,
  ) {
    super(message);
  }
}

export type ThreadStoreDeps = {
  /** Called once per question, so a settings error fails that question rather than serve. */
  llm: () => LlmClient;
  chapters: () => Promise<ChaptersFile | null>;
  /** PR mode only: the PR's comments (a PrCommentsSource), which reject when gh fails. The prompt carries them. */
  prComments?: () => Promise<PrComments>;
  /** The repo lookups read (Ask lookups spec §2); none means the model answers from the diff alone. */
  repo?: string;
  /** Where threads are kept between runs; none in memory only. */
  file?: string;
  now?: () => Date;
  newId?: () => string;
  /** Load and save problems, which never fail a request. */
  note?: (message: string) => void;
};

// Per request: adaptive thinking before a lookup or the answer shares it.
const ANSWER_MAX_TOKENS = 8192;

/**
 * The reviewer's questions, about selected lines or general, and the answers. Each question is answered in the
 * background; the UI polls list(). At most one question per thread is open at a time.
 */
export class ThreadStore {
  private readonly threads = new Map<string, Thread>();
  /** The open call of each asking thread. A reply is kept only if its call is still the thread's open one. */
  private readonly open = new Map<string, AbortController>();
  private readonly running = new Set<Promise<void>>();
  private saving: Promise<void> = Promise.resolve();
  /** For the chapters.json being asked about: a new base or head (a regenerate) gets a new one. */
  private lookups?: { key: string; repo: RepoLookups };

  private constructor(private readonly deps: ThreadStoreDeps) {}

  static async open(deps: ThreadStoreDeps): Promise<ThreadStore> {
    const store = new ThreadStore(deps);
    await store.load();
    return store;
  }

  list(): Thread[] {
    return [...this.threads.values()].map((t) => structuredClone(t));
  }

  async ask(req: AskRequest): Promise<Thread> {
    const file = await this.deps.chapters();
    if (!file) throw new AskError(409, "there is no chapters.json to ask about");
    if (req.anchor) {
      const bad = anchorError(file, req.anchor);
      if (bad) throw new AskError(400, bad);
    }
    if (req.prThread) await this.checkPrThread(req.prThread);
    const now = this.now();
    const thread: Thread = {
      id: this.deps.newId?.() ?? randomUUID(),
      ...(req.anchor && { anchor: { ...req.anchor } }),
      messages: [{ role: "user", text: req.question.trim(), at: now }],
      status: "asking",
      createdAt: now,
      ...(req.prThread ? { prThread: req.prThread } : {}),
    };
    this.threads.set(thread.id, thread);
    this.answer(thread);
    return structuredClone(thread);
  }

  /** Asks the next question. After a failure, it replaces the question that wasn't answered. */
  async followUp(id: string, req: FollowUpRequest): Promise<Thread> {
    const thread = this.get(id);
    if (thread.status === "asking") throw new AskError(409, "this thread is still waiting for an answer");
    if (thread.status === "failed") thread.messages.pop();
    thread.messages.push({ role: "user", text: req.question.trim(), at: this.now() });
    thread.status = "asking";
    delete thread.error;
    this.answer(thread);
    return structuredClone(thread);
  }

  /**
   * Withdraws the open or failed question: the call is aborted and its reply ignored. A thread left with no
   * question is deleted (null); otherwise it is back to its last answer.
   */
  cancel(id: string): Thread | null {
    const thread = this.get(id);
    if (thread.status === "answered") throw new AskError(409, "this thread has no open question");
    this.open.get(id)?.abort();
    this.open.delete(id);
    delete thread.activity;
    thread.messages.pop();
    if (thread.messages.length === 0) {
      this.threads.delete(id);
      this.save();
      return null;
    }
    thread.status = "answered";
    delete thread.error;
    this.save();
    return structuredClone(thread);
  }

  /** Resolves once every open call has settled and its result is saved. */
  async idle(): Promise<void> {
    while (this.running.size > 0) await Promise.all(this.running);
    await this.saving;
  }

  private get(id: string): Thread {
    const thread = this.threads.get(id);
    if (!thread) throw new AskError(404, `no thread ${id}`);
    return thread;
  }

  /** A question about a PR thread needs that thread on the PR: the prompt puts it first (PR-comments spec §2.5). */
  private async checkPrThread(id: string): Promise<void> {
    if (!this.deps.prComments) throw new AskError(400, "there are no PR comments to ask about: this isn't a PR");
    let comments: PrComments;
    try {
      comments = await this.deps.prComments();
    } catch (err) {
      throw new AskError(502, `couldn't load the PR's comments: ${errorMessage(err)}`);
    }
    if (!comments.threads.some((t) => t.id === id)) throw new AskError(400, `no PR thread ${id}: reload the page`);
  }

  private answer(thread: Thread): void {
    const call = new AbortController();
    this.open.set(thread.id, call);
    this.save();
    const run = this.reply(thread, call).finally(() => {
      this.running.delete(run);
      if (this.open.get(thread.id) === call) this.open.delete(thread.id);
    });
    this.running.add(run);
  }

  private async reply(thread: Thread, call: AbortController): Promise<void> {
    const started = Date.now();
    const lookups: Lookup[] = [];
    let text: string;
    let model: string;
    let prompt: NonNullable<ThreadMessage["prompt"]>;
    try {
      const file = await this.deps.chapters();
      if (!file) throw new Error("chapters.json is gone; reload the page");
      const llm = this.deps.llm();
      model = llm.model;
      // A failed read becomes a line in the prompt, never a failed question (PR-comments spec §5).
      const prComments = this.deps.prComments
        ? await this.deps.prComments().catch((err: unknown) => ({ error: errorMessage(err) }))
        : undefined;
      const { system, blocks, templates } = isLineThread(thread)
        ? renderAskPrompt(file, thread, { prComments })
        : renderGeneralPrompt(file, thread, { prComments });
      prompt = { version: PROMPT_VERSION, askVersion: ASK_PROMPT_VERSION, templates };
      const repo = this.lookupsFor(file);
      const res = await llm.toolLoop({
        answerTool: { name: ANSWER_TOOL, description: "Submit the answer to the reviewer's last message.", schema: AnswerSchema },
        lookupTools: LOOKUP_TOOLS,
        system,
        user: blocks,
        maxTokens: ANSWER_MAX_TOKENS,
        signal: call.signal,
        runTool: async (name, input) => {
          const lookup = parseLookup(name, input);
          if (!lookup) return { content: `that isn't valid input for ${name}`, isError: true };
          if (!repo) return { content: "lookups aren't available here; answer from the diff", isError: true };
          // A cancelled call may still be finishing a turn: it mustn't show on the thread.
          if (this.open.get(thread.id) === call) thread.activity = describeLookup(lookup);
          const { result, ran } = await runLookup(repo, lookup);
          if (ran) lookups.push(ran);
          return result;
        },
      });
      const parsed = AnswerSchema.safeParse(res.toolInput);
      text = (parsed.success ? parsed.data.answer : res.text).trim();
      if (!text) {
        throw new Error(
          res.stopReason === "max_tokens" ? "the answer was cut off: it hit the output limit" : "the model didn't answer",
        );
      }
    } catch (err) {
      if (this.open.get(thread.id) !== call) return;
      delete thread.activity;
      thread.status = "failed";
      thread.error = errorMessage(err);
      this.save();
      return;
    }
    if (this.open.get(thread.id) !== call) return;
    delete thread.activity;
    thread.messages.push({
      role: "assistant",
      text,
      at: this.now(),
      model,
      prompt,
      durationMs: Date.now() - started,
      ...(lookups.length ? { lookups } : {}),
    });
    thread.status = "answered";
    this.save();
  }

  private lookupsFor(file: ChaptersFile): RepoLookups | undefined {
    const { repo } = this.deps;
    if (!repo) return undefined;
    const key = `${file.baseSha}..${file.headSha}`;
    if (this.lookups?.key !== key) {
      this.lookups = { key, repo: new RepoLookups({ cwd: repo, baseSha: file.baseSha, headSha: file.headSha }) };
    }
    return this.lookups.repo;
  }

  private now(): string {
    return (this.deps.now?.() ?? new Date()).toISOString();
  }

  private async load(): Promise<void> {
    const { file, note } = this.deps;
    if (!file) return;
    let json: unknown;
    try {
      json = await readJsonOrNull(file);
    } catch (err) {
      note?.(`could not read ${file} (${errorMessage(err)}); starting with no threads`);
      return;
    }
    if (json === null) return;
    const parsed = ThreadsFileSchema.safeParse(json);
    if (!parsed.success) {
      note?.(`${file} is not a valid threads file (${summarizeZodIssues(parsed.error)}); starting with no threads`);
      return;
    }
    for (const t of parsed.data.threads) {
      if (t.status === "asking") {
        t.status = "failed";
        t.error = "the server stopped before the answer came";
      }
      this.threads.set(t.id, t);
    }
  }

  /** Saves are queued, so the file always ends with the latest state. */
  private save(): void {
    const { file, note } = this.deps;
    if (!file) return;
    // activity is live state for the UI's polls, never saved (spec §5).
    const threads = this.list().map((t) => {
      delete t.activity;
      return t;
    });
    const snapshot = { version: 1, threads };
    this.saving = this.saving
      .then(() => writeJson(file, snapshot))
      .catch((err: unknown) => note?.(`could not save ${file}: ${errorMessage(err)}`));
  }
}
