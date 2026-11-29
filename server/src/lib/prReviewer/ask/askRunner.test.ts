import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { assert } from "chai";
import { QueryTypes, Sequelize } from "sequelize";
import { GitCache } from "../gitCache.js";
import { FakeLlmClient, type FakeAsk } from "../llm/fakeClient.js";
import { LlmRequestError } from "../llm/LlmClient.js";
import {
  FixtureRepo,
  lines,
  removeDir,
  tempDir,
} from "../repoFixtures.test.js";
import { PIPELINE_VERSION } from "../runner.js";
import { AskRunner, AskStore, FAILURE } from "./askRunner.js";

// Runs only when DATABASE_URL is set, against the migrated database. Every row
// it writes belongs to a run whose org is test-ask-*, deleted after each test
// (threads and messages cascade).
const dbUrl = process.env.DATABASE_URL;

/**
 * The ask runner claims from the whole queue, so a test against a database
 * holding someone's waiting questions would answer them. Refuse instead.
 */
export async function refuseLiveThreads(sequelize: Sequelize): Promise<void> {
  const rows = await sequelize.query<{ id: string }>(
    `SELECT t.id FROM pr_reviewer_threads t
       JOIN pr_reviewer_runs r ON r.id = t.run_id
      WHERE t.status IN ('queued', 'asking') AND r.org NOT LIKE 'test-%'
      LIMIT 1`,
    { type: QueryTypes.SELECT },
  );
  if (rows.length)
    throw new Error(
      "DATABASE_URL holds queued or asking PR reviewer threads the tests would answer; run them against a scratch database",
    );
}

const fixtureDocument = JSON.parse(
  readFileSync(
    new URL(
      "../../../api/prReviewer/fixtures/chaptersDocument.json",
      import.meta.url,
    ),
    "utf8",
  ),
);

async function until(check: () => boolean | Promise<boolean>, what: string) {
  for (let i = 0; i < 500; i += 1) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out waiting for ${what}`);
}

(dbUrl ? describe : describe.skip)("ask runner", function () {
  this.timeout(20_000);
  let sequelize: Sequelize;
  let org: string;
  let up: FixtureRepo;
  let base: string;
  let head: string;
  let root: string;
  let runner: AskRunner | null;
  const logs: string[] = [];

  before(async () => {
    sequelize = new Sequelize(dbUrl as string, {
      dialect: "postgres",
      logging: false,
    });
    await refuseLiveThreads(sequelize);
  });
  beforeEach(() => {
    org = `test-ask-${randomBytes(6).toString("hex")}`;
    logs.length = 0;
    runner = null;
    root = tempDir("ask-cache");
    up = FixtureRepo.create();
    up.commit("base", { "README.md": lines("# Widgets") });
    base = up.head();
    up.checkout("feature", true);
    head = up.commit("add", { "src/retry.ts": lines("retry") });
    up.checkout("main");
  });
  afterEach(async () => {
    await runner?.stop();
    await sequelize.query(`DELETE FROM pr_reviewer_runs WHERE org = $org`, {
      bind: { org },
    });
    up.remove();
    removeDir(root);
  });
  after(() => sequelize.close());

  const github = () => ({
    installationToken: async () => "tok",
    remoteUrl: () => up.url,
    repoSizeKb: async () => 100,
    compareCommits: async () => up.prCommits(base, head),
  });

  function makeRunner(
    llm: FakeLlmClient,
    opts: { answerTimeoutMs?: number } = {},
  ) {
    runner = new AskRunner({
      store: new AskStore(sequelize, 2_000),
      llm,
      gitCache: new GitCache({ root }),
      github: github(),
      leaseMs: 2_000,
      pollMs: 20,
      log: (m) => logs.push(m),
      ...opts,
    });
    return runner;
  }

  async function insertRun(): Promise<string> {
    const [row] = await sequelize.query<{ id: string }>(
      `INSERT INTO pr_reviewer_runs
         (org, repo, pr_number, head_sha, base_sha, pipeline_version, status,
          pr_meta, created_at, updated_at)
       VALUES ($org, 'widgets', 7, $head, $base, $version, 'ready',
               '{}'::jsonb, now(), now())
       RETURNING id`,
      {
        bind: { org, head, base, version: PIPELINE_VERSION },
        type: QueryTypes.SELECT,
      },
    );
    await sequelize.query(
      `INSERT INTO pr_reviewer_documents (run_id, document, created_at)
       VALUES ($id, $doc::jsonb, now())`,
      { bind: { id: row.id, doc: JSON.stringify(fixtureDocument) } },
    );
    return row.id;
  }

  async function insertThread(
    runId: string,
    opts: {
      status?: string;
      attempt?: number;
      leaseExpiredMs?: number;
      question?: string;
    } = {},
  ): Promise<string> {
    const [row] = await sequelize.query<{ id: string }>(
      `INSERT INTO pr_reviewer_threads
         (run_id, user_email, anchor, status, attempt, lease_token,
          lease_expires_at, created_at, updated_at)
       VALUES ($runId, 'reader@playola.fm', $anchor::jsonb, $status, $attempt,
               $token, $expires, now(), now())
       RETURNING id`,
      {
        bind: {
          runId,
          anchor: JSON.stringify({ kind: "general" }),
          status: opts.status ?? "queued",
          attempt: opts.attempt ?? 0,
          token:
            opts.leaseExpiredMs !== undefined
              ? "00000000-0000-4000-8000-000000000000"
              : null,
          expires:
            opts.leaseExpiredMs !== undefined
              ? new Date(Date.now() - opts.leaseExpiredMs)
              : null,
        },
        type: QueryTypes.SELECT,
      },
    );
    await sequelize.query(
      `INSERT INTO pr_reviewer_thread_messages
         (thread_id, seq, role, body, created_at)
       VALUES ($id, 1, 'user', $body, now())`,
      { bind: { id: row.id, body: opts.question ?? "Why retry?" } },
    );
    return row.id;
  }

  const thread = async (id: string) => {
    const [row] = await sequelize.query<{
      status: string;
      activity: string | null;
      failure: string | null;
      lease_token: string | null;
      attempt: number;
    }>(`SELECT * FROM pr_reviewer_threads WHERE id = $id`, {
      bind: { id },
      type: QueryTypes.SELECT,
    });
    return row;
  };
  const messages = (id: string) =>
    sequelize.query<{
      seq: number;
      role: string;
      body: string;
      lookups: unknown;
      model: string | null;
    }>(
      `SELECT * FROM pr_reviewer_thread_messages WHERE thread_id = $id ORDER BY seq`,
      { bind: { id }, type: QueryTypes.SELECT },
    );

  it("claims a queued thread, shows the lookup as activity, then saves the answer with its lookups and model", async () => {
    const runId = await insertRun();
    const id = await insertThread(runId);
    const llm = new FakeLlmClient({
      model: "fake-model",
      delayMs: 300,
      askScript: [
        [
          { lookups: [{ name: "list_dir", input: { path: "" } }] },
          { answer: { answer: "Because \0it retries." } },
        ],
      ],
    });
    makeRunner(llm).start();
    await until(
      async () => (await thread(id)).activity === "Listing the repo root…",
      "the activity line",
    );
    assert.equal((await thread(id)).status, "asking");
    await until(async () => (await thread(id)).status === "answered", "answer");
    const t = await thread(id);
    assert.isNull(t.activity);
    assert.isNull(t.lease_token);
    const [, answer] = await messages(id);
    assert.deepInclude(answer, {
      seq: 2,
      role: "assistant",
      body: "Because it retries.",
      model: "fake-model",
    });
    assert.deepEqual(answer.lookups, [{ kind: "list", path: "" }]);
    const line = logs.find((l) => l.startsWith("pr_reviewer_ask {"));
    const logged = JSON.parse(line!.slice("pr_reviewer_ask ".length));
    assert.include(logged, {
      user_email: "reader@playola.fm",
      run_id: runId,
      thread_id: id,
      model: "fake-model",
      status: "answered",
      turns: 2,
      lookups: 1,
    });
    assert.containsAllKeys(logged, [
      "ask_prompt_version",
      "input_tokens",
      "output_tokens",
      "cache_creation_input_tokens",
      "cache_read_input_tokens",
      "duration_ms",
    ]);
  });

  it("fences a stale worker whose lease was reclaimed", async () => {
    const runId = await insertRun();
    const id = await insertThread(runId);
    const store = new AskStore(sequelize, 2_000);
    const stale = (await store.claimNext(2))!;
    await sequelize.query(
      `UPDATE pr_reviewer_threads SET lease_expires_at = now() - interval '1 second' WHERE id = $id`,
      { bind: { id } },
    );
    const fresh = (await store.claimNext(2))!;
    assert.equal(fresh.threadId, id);
    assert.notEqual(fresh.leaseToken, stale.leaseToken);
    assert.isFalse(await store.heartbeat(stale));
    assert.isFalse(await store.setActivity(stale, "Reading x…"));
    assert.isFalse(await store.answer(stale, "late", [], "m"));
    assert.isFalse(await store.fail(stale, "nope"));
    assert.lengthOf(await messages(id), 1);
    assert.isTrue(await store.answer(fresh, "ok", [], "m"));
    assert.equal((await thread(id)).status, "answered");
  });

  it("reclaims an expired lease with attempts left and answers it", async () => {
    const runId = await insertRun();
    const id = await insertThread(runId, {
      status: "asking",
      attempt: 1,
      leaseExpiredMs: 1_000,
    });
    makeRunner(new FakeLlmClient()).start();
    await until(async () => (await thread(id)).status === "answered", "answer");
    assert.equal((await thread(id)).attempt, 2);
    const [, answer] = await messages(id);
    assert.equal(answer.body, "Fake answer to: Why retry?");
  });

  it("fails an expired thread that has used its attempts", async () => {
    const runId = await insertRun();
    const id = await insertThread(runId, {
      status: "asking",
      attempt: 2,
      leaseExpiredMs: 1_000,
    });
    makeRunner(new FakeLlmClient()).start();
    await until(async () => (await thread(id)).status === "failed", "failure");
    const t = await thread(id);
    assert.equal(t.failure, FAILURE.interrupted);
    assert.isNull(t.activity);
    assert.isNull(t.lease_token);
  });

  const failsWith = async (ask: FakeAsk, failure: string, timeout?: number) => {
    const runId = await insertRun();
    const id = await insertThread(runId);
    makeRunner(new FakeLlmClient({ askScript: [ask] }), {
      answerTimeoutMs: timeout,
    }).start();
    await until(async () => (await thread(id)).status === "failed", "failure");
    assert.equal((await thread(id)).failure, failure);
    assert.lengthOf(await messages(id), 1);
  };

  it("says the model didn't answer in time when the answer's deadline passes", () =>
    failsWith(
      (req) =>
        new Promise((_, reject) =>
          req.signal?.addEventListener("abort", () =>
            reject(new Error("socket hang up")),
          ),
        ),
      FAILURE.timeout,
      100,
    ));

  it("says the thread is too long on prompt_too_long", () =>
    failsWith(
      new LlmRequestError("400 prompt is too long", "prompt_too_long"),
      FAILURE.tooLong,
    ));

  it("says the model couldn't be reached on any other error", () =>
    failsWith(new Error("ECONNRESET"), FAILURE.unreachable));

  it("says the model didn't give an answer when it ends with no answer and no text", () =>
    failsWith([{ text: "" }], FAILURE.noAnswer));

  it("does not take narration beside a tool call as the answer", () =>
    failsWith(
      [
        {
          text: "Let me check `server.ts` to confirm.",
          stopReason: "tool_use",
        },
      ],
      FAILURE.noAnswer,
    ));

  it("answers at most 4 threads at once, starting the 5th only when one settles", async () => {
    const runId = await insertRun();
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push(await insertThread(runId));
    let inFlight = 0;
    let peak = 0;
    let started = 0;
    const gates: (() => void)[] = [];
    const gated: FakeAsk = async () => {
      started++;
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise<void>((resolve) => gates.push(resolve));
      inFlight--;
      return [{ answer: { answer: "done" } }];
    };
    makeRunner(
      new FakeLlmClient({ askScript: Array.from({ length: 6 }, () => gated) }),
    ).start();
    await until(() => started === 4, "four answers started");
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(started, 4);
    gates.shift()!();
    await until(() => started === 5, "the fifth answer");
    assert.equal(inFlight, 4);
    while (started < 6 || gates.length) {
      gates.shift()?.();
      await new Promise((r) => setTimeout(r, 10));
    }
    for (const id of ids)
      await until(async () => (await thread(id)).status === "answered", id);
    assert.equal(peak, 4);
  });
});
