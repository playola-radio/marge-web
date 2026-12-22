import type { Request, RequestHandler } from "express";
import { QueryTypes, Transaction, type Sequelize } from "sequelize";
import { z } from "zod";
import type { AppDeps } from "../../app.js";
import { GitHubError, type GitHubSource } from "../../lib/prReviewer/github.js";
import { PIPELINE_VERSION, type PrMeta } from "../../lib/prReviewer/runner.js";
import type { ThreadAnchor } from "../../lib/prReviewer/ask/prompt.js";
import type { ChaptersDocument } from "../../lib/prReviewer/pipeline/schema.js";
import type { AuthedRequest } from "../middleware/security.js";

/**
 * The /v1/pr-reviewer endpoints (ApiContract.md). Runs are created here and
 * picked up by the in-process runner; every read is served from Postgres, so
 * chapters stay readable after redeploys and git-cache eviction.
 */

export interface PrReviewerDeps {
  sequelize: Sequelize;
  github: Pick<GitHubSource, "resolvePullRequest">;
  /** Tells the runner a run was just enqueued, so it checks now instead of at its next poll. */
  wake: () => void;
  /** Tells the ask worker a question was just queued. */
  wakeAsk: () => void;
}

interface RunRecord {
  id: string;
  org: string;
  repo: string;
  pr_number: number;
  head_sha: string;
  base_sha: string;
  pipeline_version: string;
  status: string;
  progress: unknown;
  failure: string | null;
  failure_detail: string | null;
  pr_meta: PrMeta;
  created_at: Date | string;
  updated_at: Date | string;
}

/** The `run` JSON every endpoint that returns a run shares. */
function runJson(r: RunRecord) {
  return {
    id: r.id,
    org: r.org,
    repo: r.repo,
    prNumber: r.pr_number,
    headSha: r.head_sha,
    baseSha: r.base_sha,
    pipelineVersion: r.pipeline_version,
    status: r.status,
    progress: r.progress ?? null,
    failure: r.failure ?? null,
    failureDetail: r.failure_detail ?? null,
    pr: r.pr_meta,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Handler = (
  deps: PrReviewerDeps,
  ...args: Parameters<RequestHandler>
) => Promise<void>;

/** Every route answers 503 when the reviewer is not configured. */
function route(deps: AppDeps, handler: Handler): RequestHandler {
  return async (req, res, next) => {
    const reviewer = deps.prReviewer;
    if (!reviewer) {
      res.status(503).json({ error: "pr_reviewer_unavailable" });
      return;
    }
    try {
      await handler(reviewer, req, res, next);
    } catch (err) {
      next(err);
    }
  };
}

async function select<T extends object>(
  sequelize: Sequelize,
  sql: string,
  bind: Record<string, unknown>,
  transaction?: Transaction,
): Promise<T[]> {
  return sequelize.query<T>(sql, {
    bind,
    transaction,
    type: QueryTypes.SELECT,
  });
}

/** The path's PR, normalized: GitHub names are case-insensitive, so runs are keyed lowercase. */
function prPath(req: Request) {
  const prNumber = Number(req.params.prNumber);
  return {
    org: String(req.params.org).toLowerCase(),
    repo: String(req.params.repo).toLowerCase(),
    prNumber:
      /^\d+$/.test(String(req.params.prNumber)) &&
      Number.isSafeInteger(prNumber) &&
      prNumber > 0 &&
      prNumber <= 2_147_483_647
        ? prNumber
        : null,
  };
}

/** Resolves the PR on GitHub; null (after answering 404) when there is no such PR. */
async function resolve(
  deps: PrReviewerDeps,
  req: Request,
  res: Parameters<RequestHandler>[1],
) {
  const { org, repo, prNumber } = prPath(req);
  if (prNumber === null) {
    res.status(404).json({ error: "pr_not_found" });
    return null;
  }
  try {
    const pr = await deps.github.resolvePullRequest(org, repo, prNumber);
    return { org, repo, prNumber, pr };
  } catch (err) {
    if (err instanceof GitHubError && err.code === "pr_not_found") {
      res.status(404).json({ error: "pr_not_found" });
      return null;
    }
    throw err;
  }
}

async function findRun(
  sequelize: Sequelize,
  runId: unknown,
): Promise<RunRecord | null> {
  if (typeof runId !== "string" || !UUID.test(runId)) return null;
  const [row] = await select<RunRecord>(
    sequelize,
    `SELECT * FROM pr_reviewer_runs WHERE id = $runId`,
    { runId },
  );
  return row ?? null;
}

function userEmail(req: Request): string | null {
  const auth = (req as AuthedRequest).auth;
  const email =
    auth && typeof auth === "object"
      ? (auth as { email?: unknown }).email
      : undefined;
  return typeof email === "string" && email ? email : null;
}

/** GET /:org/:repo/pulls/:prNumber/runs/latest — the freshness check; read-only. */
export function latest(deps: AppDeps): RequestHandler {
  return route(deps, async (reviewer, req, res) => {
    const resolved = await resolve(reviewer, req, res);
    if (!resolved) return;
    const { org, repo, prNumber, pr } = resolved;
    const runs = await select<RunRecord>(
      reviewer.sequelize,
      `SELECT * FROM pr_reviewer_runs
        WHERE org = $org AND repo = $repo AND pr_number = $prNumber
        ORDER BY created_at DESC, id DESC`,
      { org, repo, prNumber },
    );
    const newest = runs[0] ?? null;
    const run = runs.find((r) => r.status === "ready") ?? newest;
    res.json({
      pr: {
        title: pr.title,
        url: pr.url,
        baseRef: pr.baseRef,
        headRef: pr.headRef,
        commits: pr.commits,
        currentHeadSha: pr.headSha,
        currentBaseSha: pr.baseSha,
        state: pr.state,
        author: pr.author,
        body: pr.body,
        additions: pr.additions,
        deletions: pr.deletions,
        changedFiles: pr.changedFiles,
        files: pr.files,
      },
      run: run ? runJson(run) : null,
      ...(newest && run && newest.id !== run.id
        ? { newerRun: runJson(newest) }
        : {}),
    });
  });
}

/**
 * POST /:org/:repo/pulls/:prNumber/runs — find or create the run for the PR's
 * current revision. Atomic on the revision's unique key: concurrent first
 * visits converge on one row and one enqueue.
 */
export function create(deps: AppDeps): RequestHandler {
  return route(deps, async (reviewer, req, res) => {
    const resolved = await resolve(reviewer, req, res);
    if (!resolved) return;
    const { org, repo, prNumber, pr } = resolved;
    if (!pr.hasNetDiff) {
      res.status(422).json({ error: "empty_diff" });
      return;
    }
    const key = {
      org,
      repo,
      prNumber,
      headSha: pr.headSha,
      baseSha: pr.baseSha,
      version: PIPELINE_VERSION,
    };
    const prMeta: PrMeta = {
      title: pr.title,
      url: pr.url,
      baseRef: pr.baseRef,
      headRef: pr.headRef,
      commits: pr.commits,
    };
    const [inserted] = await select<RunRecord>(
      reviewer.sequelize,
      `INSERT INTO pr_reviewer_runs
         (org, repo, pr_number, head_sha, base_sha, pipeline_version, status,
          pr_meta, created_at, updated_at)
       VALUES ($org, $repo, $prNumber, $headSha, $baseSha, $version, 'queued',
               $prMeta::jsonb, now(), now())
       ON CONFLICT (org, repo, pr_number, head_sha, base_sha, pipeline_version)
       DO NOTHING
       RETURNING *`,
      { ...key, prMeta: JSON.stringify(prMeta) },
    );
    if (inserted) {
      reviewer.wake();
      res.status(201).json({ run: runJson(inserted) });
      return;
    }
    const [existing] = await select<RunRecord>(
      reviewer.sequelize,
      `SELECT * FROM pr_reviewer_runs
        WHERE org = $org AND repo = $repo AND pr_number = $prNumber
          AND head_sha = $headSha AND base_sha = $baseSha
          AND pipeline_version = $version`,
      key,
    );
    if (!existing) throw new Error("The conflicting run could not be read");
    res.status(200).json({ run: runJson(existing) });
  });
}

/** GET /runs/:runId — poll. */
export function poll(deps: AppDeps): RequestHandler {
  return route(deps, async (reviewer, req, res) => {
    const run = await findRun(reviewer.sequelize, req.params.runId);
    if (!run) {
      res.status(404).json({ error: "run_not_found" });
      return;
    }
    res.json({ run: runJson(run) });
  });
}

/** POST /runs/:runId/retry — re-enqueue this failed run's pinned revision. */
export function retry(deps: AppDeps): RequestHandler {
  return route(deps, async (reviewer, req, res) => {
    const runId = req.params.runId;
    const [updated] =
      typeof runId === "string" && UUID.test(runId)
        ? await select<RunRecord>(
            reviewer.sequelize,
            `UPDATE pr_reviewer_runs
                SET status = 'queued', attempt = 0, failure = NULL,
                    failure_detail = NULL, progress = NULL, lease_token = NULL,
                    lease_expires_at = NULL, updated_at = now()
              WHERE id = $runId AND status = 'failed'
             RETURNING *`,
            { runId },
          )
        : [];
    if (updated) {
      reviewer.wake();
      res.json({ run: runJson(updated) });
      return;
    }
    const run = await findRun(reviewer.sequelize, runId);
    if (!run) res.status(404).json({ error: "run_not_found" });
    else res.status(409).json({ error: "run_not_failed" });
  });
}

/** GET /runs/:runId/chapters — the stored document, verbatim, plus the caller's marks. */
export function chapters(deps: AppDeps): RequestHandler {
  return route(deps, async (reviewer, req, res) => {
    const run = await findRun(reviewer.sequelize, req.params.runId);
    if (!run) {
      res.status(404).json({ error: "run_not_found" });
      return;
    }
    if (run.status !== "ready") {
      res.status(409).json({ error: "run_not_ready", run: runJson(run) });
      return;
    }
    const [doc] = await select<{ document: unknown }>(
      reviewer.sequelize,
      `SELECT document FROM pr_reviewer_documents WHERE run_id = $runId`,
      { runId: run.id },
    );
    if (!doc) throw new Error(`Ready run ${run.id} has no document`);
    const marks = await select<{ chapter_key: string }>(
      reviewer.sequelize,
      `SELECT chapter_key FROM pr_reviewer_chapter_reviews
        WHERE run_id = $runId AND user_email = $email`,
      { runId: run.id, email: userEmail(req) ?? "" },
    );
    res.json({
      run: runJson(run),
      document: doc.document,
      reviewed: marks.map((m) => m.chapter_key),
    });
  });
}

/** GET /runs/:runId/files?path= — a changed markdown file's full text at the pinned head. */
export function file(deps: AppDeps): RequestHandler {
  return route(deps, async (reviewer, req, res) => {
    const run = await findRun(reviewer.sequelize, req.params.runId);
    if (!run) {
      res.status(404).json({ error: "run_not_found" });
      return;
    }
    const path = req.query.path;
    const [row] =
      typeof path === "string" && path
        ? await select<{ path: string; text: string }>(
            reviewer.sequelize,
            `SELECT path, text FROM pr_reviewer_run_files
              WHERE run_id = $runId AND path = $path`,
            { runId: run.id, path },
          )
        : [];
    if (!row) {
      res.status(404).json({ error: "file_not_available" });
      return;
    }
    res.json({ path: row.path, text: row.text });
  });
}

/** PUT / DELETE /runs/:runId/chapters/:chapterKey/reviewed — idempotent, per user. */
export function reviewed(deps: AppDeps, mark: boolean): RequestHandler {
  return route(deps, async (reviewer, req, res) => {
    const email = userEmail(req);
    if (!email) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    const run = await findRun(reviewer.sequelize, req.params.runId);
    if (!run) {
      res.status(404).json({ error: "run_not_found" });
      return;
    }
    const chapterKey = String(req.params.chapterKey);
    const [known] = await select<{ run_id: string }>(
      reviewer.sequelize,
      `SELECT run_id FROM pr_reviewer_documents
        WHERE run_id = $runId
          AND document->'chapters' @> jsonb_build_array(jsonb_build_object('key', $chapterKey::text))`,
      { runId: run.id, chapterKey },
    );
    if (!known) {
      res.status(404).json({ error: "chapter_not_found" });
      return;
    }
    await reviewer.sequelize.query(
      mark
        ? `INSERT INTO pr_reviewer_chapter_reviews
             (run_id, chapter_key, user_email, created_at)
           VALUES ($runId, $chapterKey, $email, now())
           ON CONFLICT DO NOTHING`
        : `DELETE FROM pr_reviewer_chapter_reviews
            WHERE run_id = $runId AND chapter_key = $chapterKey
              AND user_email = $email`,
      { bind: { runId: run.id, chapterKey, email } },
    );
    res.status(204).end();
  });
}

// ---------------------------------------------------------------------------
// Ask threads (design 004). Every thread route is scoped to the caller's
// lowercased email: another user's thread, or one on a different run, is
// `404 thread_not_found`, never 403.
// ---------------------------------------------------------------------------

export const QUESTION_MAX_CHARS = 4_000;
/** Questions one user may have queued or being answered at once, across all PRs. */
export const MAX_ACTIVE_QUESTIONS = 3;

interface ThreadRecord {
  id: string;
  run_id: string;
  head_sha: string;
  anchor: ThreadAnchor;
  chapter_number: number | null;
  status: string;
  activity: string | null;
  failure: string | null;
  resolved_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface MessageRecord {
  id: string;
  thread_id: string;
  role: string;
  body: string;
  lookups: unknown;
  model: string | null;
  created_at: Date | string;
}

const iso = (d: Date | string) => new Date(d).toISOString();

/** The `Thread` JSON every endpoint that returns a thread shares. */
function threadJson(t: ThreadRecord, messages: MessageRecord[]) {
  return {
    id: t.id,
    runId: t.run_id,
    headSha: t.head_sha,
    anchor: t.anchor,
    chapterNumber: t.chapter_number ?? null,
    status: t.status,
    activity: t.activity ?? null,
    failure: t.failure ?? null,
    resolved: t.resolved_at !== null,
    messages: messages.map((m) => ({
      id: m.id,
      role: m.role,
      body: m.body,
      lookups: m.role === "assistant" ? (m.lookups ?? []) : null,
      model: m.model ?? null,
      createdAt: iso(m.created_at),
    })),
    createdAt: iso(t.created_at),
    updatedAt: iso(t.updated_at),
  };
}

/**
 * The caller's threads matching `where` (over `t`, the thread, and `r`, its
 * run), newest first, as Thread JSON. `chapterNumber` comes from each
 * thread's own run's document. Both reads share one snapshot, so a thread's
 * status always matches its messages.
 */
async function loadThreads(
  sequelize: Sequelize,
  where: string,
  bind: Record<string, unknown>,
) {
  return sequelize.transaction(
    { isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ },
    (transaction) => readThreads(sequelize, where, bind, transaction),
  );
}

async function readThreads(
  sequelize: Sequelize,
  where: string,
  bind: Record<string, unknown>,
  transaction: Transaction,
) {
  const threads = await select<ThreadRecord>(
    sequelize,
    `SELECT t.*, r.head_sha,
            (SELECT c.n::int
               FROM jsonb_array_elements(d.document->'chapters')
                    WITH ORDINALITY AS c(chapter, n)
              WHERE c.chapter->>'key' = t.anchor->>'chapterKey') AS chapter_number
       FROM pr_reviewer_threads t
       JOIN pr_reviewer_runs r ON r.id = t.run_id
       LEFT JOIN pr_reviewer_documents d ON d.run_id = t.run_id
      WHERE ${where}
      ORDER BY t.created_at DESC, t.id DESC`,
    bind,
    transaction,
  );
  if (threads.length === 0) return [];
  const messages = await select<MessageRecord>(
    sequelize,
    `SELECT * FROM pr_reviewer_thread_messages
      WHERE thread_id = ANY($ids::uuid[])
      ORDER BY thread_id, seq`,
    { ids: threads.map((t) => t.id) },
    transaction,
  );
  const byThread = new Map<string, MessageRecord[]>();
  for (const m of messages)
    byThread.set(m.thread_id, [...(byThread.get(m.thread_id) ?? []), m]);
  return threads.map((t) => threadJson(t, byThread.get(t.id) ?? []));
}

async function loadThread(sequelize: Sequelize, threadId: string) {
  const [thread] = await loadThreads(sequelize, "t.id = $threadId", {
    threadId,
  });
  if (!thread) throw new Error(`Thread ${threadId} could not be read back`);
  return thread;
}

/** The asker: the JWT email, lowercased. */
const askerEmail = (req: Request) => userEmail(req)?.toLowerCase() ?? null;

/** NUL characters stripped, then trimmed; null unless 1–4,000 characters remain. */
function parseQuestion(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const question = raw.split("\0").join("").trim();
  return question.length >= 1 && question.length <= QUESTION_MAX_CHARS
    ? question
    : null;
}

const AnchorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("general") }).strict(),
  z.object({ kind: z.literal("chapter"), chapterKey: z.string() }).strict(),
  z
    .object({
      kind: z.literal("lines"),
      chapterKey: z.string(),
      step: z.number().int().min(0),
      path: z.string(),
      side: z.enum(["old", "new"]),
      start: z.number().int().min(1),
      end: z.number().int(),
    })
    .strict()
    .refine((a) => a.end >= a.start),
]);

/** The anchor, if it has exactly the contract's shape and names a chapter, step and path in the document. */
function parseAnchor(raw: unknown, doc: ChaptersDocument): ThreadAnchor | null {
  const parsed = AnchorSchema.safeParse(raw);
  if (!parsed.success) return null;
  const anchor = parsed.data;
  if (anchor.kind === "general") return anchor;
  const chapter = doc.chapters.find((c) => c.key === anchor.chapterKey);
  if (!chapter) return null;
  if (anchor.kind === "chapter") return anchor;
  const step = chapter.steps[anchor.step];
  if (!step) return null;
  const ids = new Set(step.runIds);
  const shown = doc.runs.some((r) => ids.has(r.id) && r.path === anchor.path);
  return shown ? anchor : null;
}

/** Serializes a user's asks, so the in-flight count and the insert can't race. */
async function lockAsker(
  sequelize: Sequelize,
  email: string,
  transaction: Transaction,
) {
  await sequelize.query(
    `SELECT pg_advisory_xact_lock(hashtext('pr_reviewer_ask:' || $email))`,
    { bind: { email }, transaction },
  );
}

async function activeQuestions(
  sequelize: Sequelize,
  email: string,
  transaction: Transaction,
): Promise<number> {
  const [row] = await sequelize.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM pr_reviewer_threads
      WHERE status IN ('queued', 'asking') AND user_email = $email`,
    { bind: { email }, transaction, type: QueryTypes.SELECT },
  );
  return row.n;
}

/** GET /:org/:repo/pulls/:prNumber/threads — the caller's threads on every run of the PR. */
export function listThreads(deps: AppDeps): RequestHandler {
  return route(deps, async (reviewer, req, res) => {
    const email = askerEmail(req);
    if (!email) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    const { org, repo, prNumber } = prPath(req);
    if (prNumber === null) {
      res.status(404).json({ error: "pr_not_found" });
      return;
    }
    const threads = await loadThreads(
      reviewer.sequelize,
      `r.org = $org AND r.repo = $repo AND r.pr_number = $prNumber
       AND t.user_email = $email`,
      { org, repo, prNumber, email },
    );
    res.json({ threads });
  });
}

/** POST /runs/:runId/threads — ask a new question on a ready run. */
export function createThread(deps: AppDeps): RequestHandler {
  return route(deps, async (reviewer, req, res) => {
    const email = askerEmail(req);
    if (!email) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    const { sequelize } = reviewer;
    const run = await findRun(sequelize, req.params.runId);
    if (!run) {
      res.status(404).json({ error: "run_not_found" });
      return;
    }
    if (run.status !== "ready") {
      res.status(409).json({ error: "run_not_ready" });
      return;
    }
    const question = parseQuestion(req.body?.question);
    if (question === null) {
      res.status(400).json({ error: "invalid_question" });
      return;
    }
    const [doc] = await select<{ document: ChaptersDocument }>(
      sequelize,
      `SELECT document FROM pr_reviewer_documents WHERE run_id = $runId`,
      { runId: run.id },
    );
    if (!doc) throw new Error(`Ready run ${run.id} has no document`);
    const anchor = parseAnchor(req.body?.anchor, doc.document);
    if (!anchor) {
      res.status(400).json({ error: "invalid_anchor" });
      return;
    }
    const threadId = await sequelize.transaction(async (transaction) => {
      await lockAsker(sequelize, email, transaction);
      if (
        (await activeQuestions(sequelize, email, transaction)) >=
        MAX_ACTIVE_QUESTIONS
      )
        return null;
      const [row] = await sequelize.query<{ id: string }>(
        `INSERT INTO pr_reviewer_threads
           (run_id, user_email, anchor, status, created_at, updated_at)
         VALUES ($runId, $email, $anchor::jsonb, 'queued', now(), now())
         RETURNING id`,
        {
          bind: { runId: run.id, email, anchor: JSON.stringify(anchor) },
          transaction,
          type: QueryTypes.SELECT,
        },
      );
      await sequelize.query(
        `INSERT INTO pr_reviewer_thread_messages
           (thread_id, seq, role, body, created_at)
         VALUES ($threadId, 1, 'user', $question, now())`,
        { bind: { threadId: row.id, question }, transaction },
      );
      return row.id;
    });
    if (!threadId) {
      res.status(429).json({ error: "too_many_active_questions" });
      return;
    }
    // Read back before waking the worker, so the reply shows the thread queued.
    const thread = await loadThread(sequelize, threadId);
    reviewer.wakeAsk();
    res.status(201).json({ thread });
  });
}

/** The path's run and thread ids, or null (after answering 404) when either isn't a UUID. */
function threadPath(req: Request, res: Parameters<RequestHandler>[1]) {
  const { runId, threadId } = req.params;
  if (
    typeof runId !== "string" ||
    typeof threadId !== "string" ||
    !UUID.test(runId) ||
    !UUID.test(threadId)
  ) {
    res.status(404).json({ error: "thread_not_found" });
    return null;
  }
  return { runId, threadId };
}

/** POST /runs/:runId/threads/:threadId/messages — a follow-up, or Ask again after a failure. */
export function followUp(deps: AppDeps): RequestHandler {
  return route(deps, async (reviewer, req, res) => {
    const email = askerEmail(req);
    if (!email) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    const path = threadPath(req, res);
    if (!path) return;
    const question = parseQuestion(req.body?.question);
    if (question === null) {
      res.status(400).json({ error: "invalid_question" });
      return;
    }
    const { sequelize } = reviewer;
    const outcome = await sequelize.transaction(async (transaction) => {
      await lockAsker(sequelize, email, transaction);
      const [thread] = await sequelize.query<{ status: string }>(
        `SELECT status FROM pr_reviewer_threads
          WHERE id = $threadId AND run_id = $runId AND user_email = $email
          FOR UPDATE`,
        {
          bind: { ...path, email },
          transaction,
          type: QueryTypes.SELECT,
        },
      );
      if (!thread) return "not_found" as const;
      if (thread.status === "queued" || thread.status === "asking")
        return "asking" as const;
      if (
        (await activeQuestions(sequelize, email, transaction)) >=
        MAX_ACTIVE_QUESTIONS
      )
        return "too_many" as const;
      const bind = { threadId: path.threadId, question };
      if (thread.status === "failed")
        await sequelize.query(
          `UPDATE pr_reviewer_thread_messages
              SET body = $question, created_at = now()
            WHERE thread_id = $threadId AND role = 'user'
              AND seq = (SELECT max(seq) FROM pr_reviewer_thread_messages
                          WHERE thread_id = $threadId)`,
          { bind, transaction },
        );
      else
        await sequelize.query(
          `INSERT INTO pr_reviewer_thread_messages
             (thread_id, seq, role, body, created_at)
           SELECT $threadId, coalesce(max(seq), 0) + 1, 'user', $question, now()
             FROM pr_reviewer_thread_messages WHERE thread_id = $threadId`,
          { bind, transaction },
        );
      await sequelize.query(
        `UPDATE pr_reviewer_threads
            SET status = 'queued', attempt = 0, activity = NULL,
                failure = NULL, resolved_at = NULL, lease_token = NULL,
                lease_expires_at = NULL, updated_at = now()
          WHERE id = $threadId`,
        { bind: { threadId: path.threadId }, transaction },
      );
      return "queued" as const;
    });
    if (outcome === "not_found") {
      res.status(404).json({ error: "thread_not_found" });
      return;
    }
    if (outcome === "asking") {
      res.status(409).json({ error: "thread_asking" });
      return;
    }
    if (outcome === "too_many") {
      res.status(429).json({ error: "too_many_active_questions" });
      return;
    }
    const thread = await loadThread(sequelize, path.threadId);
    reviewer.wakeAsk();
    res.status(201).json({ thread });
  });
}

/** PUT / DELETE /runs/:runId/threads/:threadId/resolved — idempotent, owner only. */
export function resolved(deps: AppDeps, resolve: boolean): RequestHandler {
  return route(deps, async (reviewer, req, res) => {
    const email = askerEmail(req);
    if (!email) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    const path = threadPath(req, res);
    if (!path) return;
    const rows = await select<{ id: string }>(
      reviewer.sequelize,
      `UPDATE pr_reviewer_threads
          SET resolved_at = ${resolve ? "coalesce(resolved_at, now())" : "NULL"}
        WHERE id = $threadId AND run_id = $runId AND user_email = $email
       RETURNING id`,
      { ...path, email },
    );
    if (rows.length === 0) {
      res.status(404).json({ error: "thread_not_found" });
      return;
    }
    res.status(204).end();
  });
}
