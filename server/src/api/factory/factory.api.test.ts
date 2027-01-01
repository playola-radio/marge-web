import { randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import { assert } from "chai";
import request from "supertest";
import jwt from "jsonwebtoken";
import { buildApp } from "../../app.js";
import { loadConfig } from "../../lib/config/index.js";
import { MemoryKV } from "../../lib/kv/index.js";
import { MemoryFactoryHistory } from "../../lib/factoryHistory/index.js";
import { FACTORY_SNAPSHOT_KEY } from "../../lib/factorySync/index.js";
import {
  OWNER_ANSWERS_KEY,
  type OwnerAnswer,
} from "../../lib/ownerAnswers/index.js";
import {
  ONBOARD_REQUESTS_KEY,
  type OnboardRequest,
} from "../../lib/repoChecks/index.js";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const FACTORY_TOKEN = "factory-token";

/** The example sync body from ApiContract.md: two builds, one event, one artifact. */
function validSync(): Json {
  return {
    catalog: {
      statuses: [
        {
          key: "needs_you",
          label: "Needs you",
          shortLabel: "You",
          role: "attention",
        },
        {
          key: "stopped",
          label: "Stopped",
          shortLabel: "Stopped",
          role: "failure",
        },
        {
          key: "no_progress",
          label: "No progress",
          shortLabel: "Quiet",
          role: "quiet",
        },
        {
          key: "running",
          label: "Running",
          shortLabel: "Running",
          role: "active",
        },
        { key: "done", label: "Done", shortLabel: "Done", role: "complete" },
      ],
    },
    snapshot: {
      builds: [
        {
          runId: "98093cbb-16c0-43a9-b026-cc9b1d91c47a",
          repo: "playola-radio/playola",
          designNumber: "014",
          designName: "Recorded shows",
          status: "needs_you",
          stages: ["Implement", "Review gate", "PR open", "Reviewers", "Merge"],
          currentStage: 4,
          reason: "Reviews answered. Ready for you to merge.",
          pr: {
            position: 2,
            total: 3,
            number: 812,
            url: "https://github.com/playola-radio/playola/pull/812",
          },
          lastEventAt: "2026-11-21T18:34:04.801Z",
        },
        {
          runId: "3f0e2a51-7b8c-4d2e-9a61-0c5d8e7f1b24",
          repo: "playola-radio/factory",
          designNumber: "004",
          designName: "Notify on pause",
          status: "no_progress",
          stages: ["Implement", "Review gate", "PR open", "Reviewers", "Merge"],
          currentStage: 0,
          reason: "Still implementing. Nothing new for 1 h 10 min.",
          pr: { position: 1, total: 1, number: null, url: null },
          lastEventAt: "2026-11-21T17:32:10.000Z",
        },
      ],
      counts: { upNext: 3, planNotFinished: 1, done: 22 },
    },
    events: [
      {
        id: "0d841412-1ae9-4af5-9c3d-a2e58a6099f0",
        runId: "98093cbb-16c0-43a9-b026-cc9b1d91c47a",
        at: "2026-11-21T18:34:04.801Z",
        repo: "playola-radio/playola",
        design: "014-recorded-shows",
        pr: 2,
        type: "pr waiting on owner",
        details: {
          number: 812,
          url: "https://github.com/playola-radio/playola/pull/812",
        },
        artifactId: "0969de36-50de-4b61-9340-408a40d162ae",
      },
    ],
    artifacts: [
      {
        id: "0969de36-50de-4b61-9340-408a40d162ae",
        kind: "pr_report",
        at: "2026-11-21T18:34:04.801Z",
        body: { implementation: {}, gate: {}, pullRequest: {}, review: {} },
      },
    ],
  };
}

/** A second, different sync (body B): new run, new event, new artifact. */
function otherSync(): Json {
  const body = validSync();
  body.snapshot.builds = [
    {
      ...body.snapshot.builds[1],
      runId: "aa0e2a51-7b8c-4d2e-9a61-0c5d8e7f1b24",
      status: "running",
      reason: "Implementing.",
    },
  ];
  body.snapshot.counts = { upNext: 2, planNotFinished: 0, done: 23 };
  body.events = [
    {
      id: "bb841412-1ae9-4af5-9c3d-a2e58a6099f0",
      runId: "aa0e2a51-7b8c-4d2e-9a61-0c5d8e7f1b24",
      at: "2026-11-21T19:00:00.000Z",
      repo: "playola-radio/factory",
      design: "004-notify-on-pause",
      pr: 1,
      type: "gate clean",
      details: {},
      artifactId: "cc69de36-50de-4b61-9340-408a40d162ae",
    },
  ];
  body.artifacts = [
    {
      id: "cc69de36-50de-4b61-9340-408a40d162ae",
      kind: "pr_report",
      at: "2026-11-21T19:00:00.000Z",
      body: { implementation: { summary: "B" } },
    },
  ];
  return body;
}

const margeToken = () =>
  jwt.sign({ email: "owner@example.com", name: "Owner" }, "test-secret", {
    algorithm: "HS256",
  });

describe("factory sync and snapshot", () => {
  const prevSecret = process.env.JWT_SECRET;
  before(() => {
    process.env.JWT_SECRET = "test-secret";
  });
  after(() => {
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
  });

  function makeApp(
    opts: {
      token?: string | null;
      kv?: MemoryKV;
      history?: MemoryFactoryHistory;
    } = {},
  ) {
    const env: Record<string, string> = {
      BASE_URL: "http://localhost",
      KV_BACKEND: "memory",
      JWT_SECRET: "test-secret",
    };
    const token = opts.token === undefined ? FACTORY_TOKEN : opts.token;
    if (token !== null) env.FACTORY_REPORT_TOKEN = token;
    const kv = opts.kv ?? new MemoryKV();
    const history = opts.history ?? new MemoryFactoryHistory();
    const app = buildApp({
      kv,
      config: loadConfig(env as NodeJS.ProcessEnv),
      factoryHistory: history,
    });
    const push = (
      body: unknown,
      auth: string | null = `Bearer ${FACTORY_TOKEN}`,
    ) => {
      const req = request(app).post("/v1/factory/sync");
      if (auth !== null) req.set("Authorization", auth);
      return typeof body === "string"
        ? req.set("Content-Type", "application/json").send(body)
        : req.send(body as object);
    };
    const get = (
      path: string,
      auth: string | null = `Bearer ${margeToken()}`,
    ) => {
      const req = request(app).get(`/v1/factory/${path}`);
      if (auth !== null) req.set("Authorization", auth);
      return req;
    };
    const post = (
      path: string,
      body?: unknown,
      auth: string | null = `Bearer ${margeToken()}`,
    ) => {
      const req = request(app).post(`/v1/factory/${path}`);
      if (auth !== null) req.set("Authorization", auth);
      return body === undefined ? req : req.send(body as object);
    };
    const read = (auth?: string | null) => get("snapshot", auth);
    return { app, history, push, read, get, post, kv };
  }

  const historyCopy = (history: MemoryFactoryHistory) => ({
    artifacts: [...history.artifacts.values()],
    events: [...history.events.values()],
  });

  describe("auth", () => {
    it("accepts a valid push with the factory token and answers 204", async () => {
      const { push } = makeApp();
      const res = await push(validSync());
      assert.strictEqual(res.status, 204);
      assert.strictEqual(res.text, "");
    });

    it("returns the latest state, as sent, to a signed-in marge user", async () => {
      const { push, read } = makeApp();
      const body = validSync();
      body.snapshot.builds[0].somethingNew = { extra: true };
      const before = Date.now();
      assert.strictEqual((await push(body)).status, 204);
      const after = Date.now();
      const res = await read();
      assert.strictEqual(res.status, 200);
      assert.deepEqual(res.body.catalog, body.catalog);
      assert.deepEqual(res.body.snapshot, body.snapshot);
      const receivedAt = Date.parse(res.body.receivedAt);
      assert.isAtLeast(receivedAt, before);
      assert.isAtMost(receivedAt, after);
      assert.strictEqual(
        res.body.receivedAt,
        new Date(receivedAt).toISOString(),
      );
      assert.strictEqual(
        res.body.serverNow,
        new Date(Date.parse(res.body.serverNow)).toISOString(),
      );
      assert.isAtLeast(Date.parse(res.body.serverNow), receivedAt);
    });

    it('answers "never reported" before any push', async () => {
      const { read } = makeApp();
      const before = Date.now();
      const res = await read();
      assert.strictEqual(res.status, 200);
      assert.include(res.body, {
        catalog: null,
        snapshot: null,
        receivedAt: null,
      });
      assert.deepEqual(
        Object.keys(res.body).sort(),
        ["answers", "catalog", "receivedAt", "serverNow", "snapshot"].sort(),
      );
      assert.deepEqual(res.body.answers, {});
      assert.isAtLeast(Date.parse(res.body.serverNow), before - 1);
    });

    it("replaces the latest state on a second push", async () => {
      const { push, read } = makeApp();
      await push(validSync());
      await push(otherSync());
      const res = await read();
      assert.deepEqual(res.body.snapshot, otherSync().snapshot);
    });

    for (const [name, auth] of [
      ["no Authorization header", null],
      ["a wrong token", "Bearer not-the-factory-token"],
      ["a valid marge token", "MARGE"],
      ["the token without Bearer", FACTORY_TOKEN],
    ] as const) {
      it(`refuses a push with ${name} (401)`, async () => {
        const { push, read, history } = makeApp();
        const header = auth === "MARGE" ? `Bearer ${margeToken()}` : auth;
        const res = await push(validSync(), header);
        assert.strictEqual(res.status, 401);
        assert.deepEqual(res.body, { error: "unauthorized" });
        assert.isNull((await read()).body.snapshot);
        assert.strictEqual(history.events.size, 0);
        assert.strictEqual(history.artifacts.size, 0);
      });
    }

    it("refuses every push while FACTORY_REPORT_TOKEN is unset", async () => {
      const { push } = makeApp({ token: null });
      const res = await push(validSync());
      assert.strictEqual(res.status, 401);
      assert.deepEqual(res.body, { error: "unauthorized" });
    });

    it("refuses GET with no token, and with the factory token", async () => {
      const { push, read } = makeApp();
      await push(validSync());
      for (const auth of [null, `Bearer ${FACTORY_TOKEN}`]) {
        const res = await read(auth);
        assert.strictEqual(res.status, 401);
        assert.deepEqual(res.body, { error: "unauthorized" });
      }
    });

    it("answers 401, not 400, to a wrong token whatever the body", async () => {
      const { push } = makeApp();
      const invalid = validSync();
      delete invalid.catalog;
      for (const body of [invalid, "{", "null"]) {
        const res = await push(body, "Bearer wrong");
        assert.strictEqual(res.status, 401);
        assert.deepEqual(res.body, { error: "unauthorized" });
      }
    });

    it("answers 400 invalid_sync to malformed JSON or a bare null, storing nothing", async () => {
      const { push, read, history } = makeApp();
      await push(validSync());
      const first = await read();
      const stored = historyCopy(history);
      for (const raw of ["{", "null", "42"]) {
        const res = await push(raw);
        assert.strictEqual(res.status, 400);
        assert.deepEqual(res.body, { error: "invalid_sync" });
      }
      const after = await read();
      assert.deepEqual(after.body.snapshot, first.body.snapshot);
      assert.strictEqual(after.body.receivedAt, first.body.receivedAt);
      assert.deepEqual(historyCopy(history), stored);
    });

    it("answers 413 invalid_sync to a body over 5 MB", async () => {
      const { push } = makeApp();
      const raw = `{"padding":"${"a".repeat(5 * 1024 * 1024 + 1)}"}`;
      const res = await push(raw);
      assert.strictEqual(res.status, 413);
      assert.deepEqual(res.body, { error: "invalid_sync" });
    });

    // The factory gzips every push: Render's edge firewall 403s a plain JSON
    // body quoting a shell command, and it does not read gzipped bytes.
    const pushGzipped = (app: ReturnType<typeof makeApp>, raw: string) =>
      request(app.app)
        .post("/v1/factory/sync")
        .set("Authorization", `Bearer ${FACTORY_TOKEN}`)
        .set("Content-Type", "application/json")
        .set("Content-Encoding", "gzip")
        // Sent as the bytes themselves; superagent would JSON-encode a Buffer.
        .serialize((bytes: Buffer) => bytes)
        .send(gzipSync(raw));

    it("stores a gzipped push as if it were sent plain", async () => {
      const app = makeApp();
      const body = validSync();
      body.artifacts[0].body.implementation = {
        summary: "run `python -m perf.reap` once",
      };
      const res = await pushGzipped(app, JSON.stringify(body));
      assert.strictEqual(res.status, 204);
      assert.deepEqual(historyCopy(app.history), {
        artifacts: body.artifacts,
        events: body.events,
      });
    });

    it("answers 413 invalid_sync to a gzipped body over 5 MB once inflated", async () => {
      const app = makeApp();
      const raw = `{"padding":"${"a".repeat(5 * 1024 * 1024 + 1)}"}`;
      const res = await pushGzipped(app, raw);
      assert.strictEqual(res.status, 413);
      assert.deepEqual(res.body, { error: "invalid_sync" });
    });
  });

  describe("history", () => {
    it("keeps the artifact and the event as sent, without unknown fields", async () => {
      const { push, history } = makeApp();
      const body = validSync();
      body.events[0].unknown = "dropped";
      body.artifacts[0].unknown = "dropped";
      assert.strictEqual((await push(body)).status, 204);
      assert.deepEqual(historyCopy(history), {
        artifacts: validSync().artifacts,
        events: validSync().events,
      });
    });

    it("keeps exactly one copy when the same body is sent twice", async () => {
      const { push, history } = makeApp();
      assert.strictEqual((await push(validSync())).status, 204);
      assert.strictEqual((await push(validSync())).status, 204);
      assert.strictEqual(history.events.size, 1);
      assert.strictEqual(history.artifacts.size, 1);
    });

    it("keeps the first copy when an event id is resent with a different type", async () => {
      const { push, history } = makeApp();
      await push(validSync());
      const resend = validSync();
      resend.events[0].type = "something else";
      assert.strictEqual((await push(resend)).status, 204);
      assert.strictEqual(
        history.events.get(validSync().events[0].id)?.type,
        "pr waiting on owner",
      );
    });

    it("stores an event without pr, details or artifactId as null, {} and null", async () => {
      const { push, history } = makeApp();
      const body = validSync();
      delete body.events[0].pr;
      delete body.events[0].details;
      delete body.events[0].artifactId;
      assert.strictEqual((await push(body)).status, 204);
      assert.deepInclude(history.events.get(body.events[0].id), {
        pr: null,
        details: {},
        artifactId: null,
      });
    });

    it("accepts a heartbeat, updating receivedAt and adding nothing", async () => {
      const { push, read, history } = makeApp();
      await push(validSync());
      const first = await read();
      const stored = historyCopy(history);
      await new Promise((resolve) => setTimeout(resolve, 5));
      const heartbeat = validSync();
      heartbeat.events = [];
      heartbeat.artifacts = [];
      assert.strictEqual((await push(heartbeat)).status, 204);
      const after = await read();
      assert.isAbove(
        Date.parse(after.body.receivedAt),
        Date.parse(first.body.receivedAt),
      );
      assert.deepEqual(historyCopy(history), stored);
    });
  });

  describe("validation", () => {
    const status = (key: string) => ({
      key,
      label: key,
      shortLabel: "x",
      role: "active",
    });
    const build = (b: Json, i: number) => ({
      ...b,
      runId: randomUUID(),
      designName: `D ${i}`,
    });
    const event = (i: number) => ({
      id: randomUUID(),
      runId: randomUUID(),
      at: "2026-11-21T18:34:04.801Z",
      repo: "playola-radio/playola",
      design: "014-recorded-shows",
      type: `event ${i}`,
    });
    const artifact = () => ({
      id: randomUUID(),
      kind: "pr_report",
      at: "2026-11-21T18:34:04.801Z",
      body: {},
    });
    const b0 = (s: Json) => s.snapshot.builds[0];
    const e0 = (s: Json) => s.events[0];
    const a0 = (s: Json) => s.artifacts[0];

    const cases: Array<[string, (s: Json) => unknown]> = [
      ["no catalog", (s) => delete s.catalog],
      ["catalog.statuses: []", (s) => (s.catalog.statuses = [])],
      [
        "21 statuses",
        (s) =>
          (s.catalog.statuses = [
            ...s.catalog.statuses,
            ...Array.from({ length: 16 }, (_, i) => status(`extra_${i}`)),
          ]),
      ],
      [
        'a status key "Needs you"',
        (s) => (s.catalog.statuses[0].key = "Needs you"),
      ],
      [
        "two statuses with the same key",
        (s) => (s.catalog.statuses[1].key = "needs_you"),
      ],
      [
        "a 31-char label",
        (s) => (s.catalog.statuses[0].label = "L".repeat(31)),
      ],
      [
        "a 13-char shortLabel",
        (s) => (s.catalog.statuses[0].shortLabel = "S".repeat(13)),
      ],
      ["an empty role", (s) => (s.catalog.statuses[0].role = "")],
      ["no snapshot.builds", (s) => delete s.snapshot.builds],
      [
        "51 builds",
        (s) =>
          (s.snapshot.builds = Array.from({ length: 51 }, (_, i) =>
            build(b0(s), i),
          )),
      ],
      [
        "two builds with the same runId",
        (s) => (s.snapshot.builds[1].runId = b0(s).runId),
      ],
      ['runId: "abc"', (s) => (b0(s).runId = "abc")],
      [
        "a build status that is not a catalog key",
        (s) => (b0(s).status = "waiting"),
      ],
      ['designNumber: "14"', (s) => (b0(s).designNumber = "14")],
      ["an empty designName", (s) => (b0(s).designName = "")],
      ["a 121-char designName", (s) => (b0(s).designName = "D".repeat(121))],
      ["stages: []", (s) => (b0(s).stages = [])],
      [
        "11 stages",
        (s) =>
          (b0(s).stages = Array.from({ length: 11 }, (_, i) => `Stage ${i}`)),
      ],
      ['a stage ""', (s) => (b0(s).stages[1] = "")],
      [
        "currentStage equal to stages.length",
        (s) => (b0(s).currentStage = b0(s).stages.length),
      ],
      ["currentStage -1", (s) => (b0(s).currentStage = -1)],
      ["currentStage 1.5", (s) => (b0(s).currentStage = 1.5)],
      ["a 301-char reason", (s) => (b0(s).reason = "r".repeat(301))],
      ["pr.position: 0", (s) => (b0(s).pr.position = 0)],
      ["pr.position > total", (s) => (b0(s).pr.position = 4)],
      ["pr.number set with url: null", (s) => (b0(s).pr.url = null)],
      [
        "pr.url starting http://",
        (s) => (b0(s).pr.url = "http://github.com/x/y/pull/1"),
      ],
      ['lastEventAt: "yesterday"', (s) => (b0(s).lastEventAt = "yesterday")],
      [
        "lastEventAt in RFC 1123 form",
        (s) => (b0(s).lastEventAt = "Thu, 01 Jan 1970 00:00:00 GMT"),
      ],
      [
        "lastEventAt on 30 February",
        (s) => (b0(s).lastEventAt = "2026-02-30T12:00:00Z"),
      ],
      [
        "lastEventAt in month 13",
        (s) => (b0(s).lastEventAt = "2026-13-21T17:32:10Z"),
      ],
      [
        "lastEventAt at hour 25",
        (s) => (b0(s).lastEventAt = "2026-11-21T25:32:10Z"),
      ],
      ["counts.done: -1", (s) => (s.snapshot.counts.done = -1)],
      ["no counts", (s) => delete s.snapshot.counts],
      ["no events", (s) => delete s.events],
      [
        "501 events",
        (s) => (s.events = Array.from({ length: 501 }, (_, i) => event(i))),
      ],
      [
        "two events with the same id",
        (s) => s.events.push({ ...e0(s), type: "again" }),
      ],
      ["an event id in upper case", (s) => (e0(s).id = e0(s).id.toUpperCase())],
      ["an event at 30 February", (s) => (e0(s).at = "2026-02-30T12:00:00Z")],
      ["an empty event type", (s) => (e0(s).type = "")],
      ["event pr: 0", (s) => (e0(s).pr = 0)],
      ["event details: []", (s) => (e0(s).details = [])],
      ["event details: null", (s) => (e0(s).details = null)],
      [
        "an event artifactId not in this body",
        (s) => (e0(s).artifactId = randomUUID()),
      ],
      ["no artifacts", (s) => delete s.artifacts],
      [
        "51 artifacts",
        (s) => (s.artifacts = Array.from({ length: 51 }, artifact)),
      ],
      ["two artifacts with the same id", (s) => s.artifacts.push({ ...a0(s) })],
      ["an artifact body that is a string", (s) => (a0(s).body = "report")],
      [
        "an artifact body over 262,144 bytes",
        (s) => (a0(s).body = { text: "x".repeat(262144) }),
      ],
      [
        "an artifact body over the limit in UTF-8 bytes only",
        (s) => (a0(s).body = { text: "é".repeat(140000) }),
      ],
    ];

    for (const [name, mutate] of cases) {
      it(`rejects ${name} with 400 invalid_sync and stores nothing`, async () => {
        const { push, read, history } = makeApp();
        assert.strictEqual((await push(validSync())).status, 204);
        const first = await read();
        const stored = historyCopy(history);
        const body = validSync();
        mutate(body);
        const res = await push(body);
        assert.strictEqual(res.status, 400);
        assert.deepEqual(res.body, { error: "invalid_sync" });
        const after = await read();
        assert.deepEqual(after.body.snapshot, first.body.snapshot);
        assert.strictEqual(after.body.receivedAt, first.body.receivedAt);
        assert.deepEqual(historyCopy(history), stored);
      });
    }

    it("rejects a body that is a JSON array with 400 invalid_sync", async () => {
      const { push } = makeApp();
      const res = await push([validSync()]);
      assert.strictEqual(res.status, 400);
      assert.deepEqual(res.body, { error: "invalid_sync" });
    });
  });

  describe("accepted edge values", () => {
    it("accepts builds: []", async () => {
      const { push } = makeApp();
      const body = validSync();
      body.snapshot.builds = [];
      assert.strictEqual((await push(body)).status, 204);
    });

    it("accepts a role marge has no look for and returns it unchanged", async () => {
      const { push, read } = makeApp();
      const body = validSync();
      body.catalog.statuses.push({
        key: "waiting",
        label: "Waiting",
        shortLabel: "Wait",
        role: "waiting",
      });
      assert.strictEqual((await push(body)).status, 204);
      assert.deepEqual((await read()).body.catalog, body.catalog);
    });

    it("accepts two builds of the same repo and design with different runIds", async () => {
      const { push } = makeApp();
      const body = validSync();
      body.snapshot.builds[1].repo = body.snapshot.builds[0].repo;
      body.snapshot.builds[1].designNumber =
        body.snapshot.builds[0].designNumber;
      assert.strictEqual((await push(body)).status, 204);
    });

    it("accepts a microsecond lastEventAt and returns that exact string", async () => {
      const { push, read } = makeApp();
      const body = validSync();
      body.snapshot.builds[0].lastEventAt = "2026-11-21T17:32:10.123456Z";
      assert.strictEqual((await push(body)).status, 204);
      assert.strictEqual(
        (await read()).body.snapshot.builds[0].lastEventAt,
        "2026-11-21T17:32:10.123456Z",
      );
    });
  });

  describe("storage", () => {
    it("stores the latest state under factory:snapshot for 365 days", async () => {
      const kv = new MemoryKV();
      const puts: Array<[string, string, number]> = [];
      const put = kv.put.bind(kv);
      kv.put = async (key, val, ttl) => {
        puts.push([key, val, ttl]);
        await put(key, val, ttl);
      };
      const { push } = makeApp({ kv });
      assert.strictEqual((await push(validSync())).status, 204);
      assert.lengthOf(puts, 1);
      assert.strictEqual(puts[0][0], "factory:snapshot");
      assert.strictEqual(puts[0][2], 31536000);
      const stored = JSON.parse(puts[0][1]);
      assert.deepEqual(Object.keys(stored).sort(), [
        "catalog",
        "receivedAt",
        "snapshot",
      ]);
    });
  });

  describe("failed push, then resend", () => {
    it("answers 500 when the latest state fails to save, and a resend completes it", async () => {
      const kv = new MemoryKV();
      const put = kv.put.bind(kv);
      let failNext = false;
      kv.put = async (key, val, ttl) => {
        if (failNext) {
          failNext = false;
          throw new Error("database unreachable");
        }
        await put(key, val, ttl);
      };
      const { push, read, history } = makeApp({ kv });
      const a = validSync();
      const b = otherSync();
      assert.strictEqual((await push(a)).status, 204);

      failNext = true;
      const failed = await push(b);
      assert.strictEqual(failed.status, 500);
      assert.deepEqual(failed.body, { error: "internal_error" });
      assert.deepEqual((await read()).body.snapshot, a.snapshot);
      assert.isTrue(history.events.has(b.events[0].id));
      assert.isTrue(history.artifacts.has(b.artifacts[0].id));

      assert.strictEqual((await push(b)).status, 204);
      assert.deepEqual((await read()).body.snapshot, b.snapshot);
      assert.lengthOf(
        [...history.events.keys()].filter((id) => id === b.events[0].id),
        1,
      );
      assert.lengthOf(
        [...history.artifacts.keys()].filter((id) => id === b.artifacts[0].id),
        1,
      );
      assert.strictEqual(history.events.size, 2);
      assert.strictEqual(history.artifacts.size, 2);
    });
  });

  describe("reading builds back", () => {
    const LIVE_RUN = "98093cbb-16c0-43a9-b026-cc9b1d91c47a";
    const ENDED_RUN = "5b1f7c52-94c5-4a0e-8d0e-6f2f0a9d7e11";
    const REFUSED = "build refused for space";
    const uuid = (n: number) =>
      `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const prUrl = (n: number) =>
      `https://github.com/playola-radio/marge-web/pull/${n}`;

    let lastId: number;
    beforeEach(() => {
      lastId = 0;
    });
    const event = (runId: string, at: string, over: Json = {}): Json => ({
      id: uuid(++lastId),
      runId,
      at,
      repo: "playola-radio/marge-web",
      design: "003-pr-reviewer-read",
      pr: null,
      type: "design claimed",
      ...over,
    });
    const status = (runId: string, over: Json = {}): Json => ({
      ...validSync().snapshot.builds[0],
      runId,
      ...over,
    });
    /** A push reporting these builds and events, with a report for each event that has a `url`. */
    const syncOf = (builds: Json[], events: Json[]): Json => {
      const body = validSync();
      body.snapshot.builds = builds;
      body.artifacts = [];
      body.events = events.map(({ url, ...rest }) => {
        if (!url) return rest;
        const id = uuid(1000 + ++lastId);
        body.artifacts.push({
          id,
          kind: "pr_report",
          at: rest.at,
          body: { pullRequest: { url } },
        });
        return { ...rest, artifactId: id };
      });
      return body;
    };
    /** One build in flight and one ended, the same shapes as the contract's examples. */
    const liveAndEnded = () =>
      syncOf(
        [status(LIVE_RUN)],
        [
          event(LIVE_RUN, "2026-11-27T16:15:00Z", {
            repo: "playola-radio/playola",
            design: "014-recorded-shows",
          }),
          event(LIVE_RUN, "2026-11-28T01:55:12.301Z", {
            repo: "playola-radio/playola",
            design: "014-recorded-shows",
            pr: 1,
            type: "pr opened",
            url: "https://github.com/playola-radio/playola/pull/1172",
          }),
          event(ENDED_RUN, "2026-11-23T18:32:00Z"),
          event(ENDED_RUN, "2026-11-23T19:00:00Z", {
            pr: 1,
            type: "pr merged",
          }),
          event(ENDED_RUN, "2026-11-23T20:00:00Z", {
            pr: 2,
            type: "pr merged",
            url: prUrl(25),
          }),
          event(ENDED_RUN, "2026-11-24T17:20:05.120Z", {
            pr: 3,
            type: "pr started",
          }),
          event(ENDED_RUN, "2026-11-24T17:20:05.120Z", {
            type: "design abandoned",
          }),
        ],
      );
    const endedBuilds = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        event(
          uuid(10_000 + i),
          new Date(Date.UTC(2026, 9, 1) + i * 60_000).toISOString(),
        ),
      );
    const runIds = (builds: Json[]) => builds.map((b) => b.runId);

    for (const path of ["builds", `builds/${LIVE_RUN}`]) {
      it(`refuses GET ${path} with no token, and with the factory token`, async () => {
        const { push, get } = makeApp();
        await push(liveAndEnded());
        for (const auth of [null, `Bearer ${FACTORY_TOKEN}`]) {
          const res = await get(path, auth);
          assert.strictEqual(res.status, 401);
          assert.deepEqual(res.body, { error: "unauthorized" });
        }
      });

      it(`answers 500 to GET ${path} when the history store throws`, async () => {
        const history = new MemoryFactoryHistory();
        history.listRunEvents = history.getRunEvents = async () => {
          throw new Error("database unreachable");
        };
        const { get } = makeApp({ history });
        const res = await get(path);
        assert.strictEqual(res.status, 500);
        assert.deepEqual(res.body, { error: "internal_error" });
      });
    }

    describe("GET /v1/factory/builds", () => {
      it("answers empty lists on a new marge", async () => {
        const { get } = makeApp();
        const before = Date.now();
        const res = await get("builds");
        assert.strictEqual(res.status, 200);
        const { serverNow, ...rest } = res.body;
        assert.deepEqual(rest, {
          inFlight: [],
          ended: [],
          truncated: false,
          snapshotReceivedAt: null,
        });
        assert.strictEqual(serverNow, new Date(serverNow).toISOString());
        assert.isAtLeast(Date.parse(serverNow), before);
      });

      it("answers one build in flight and one ended, with no searchUrl and no reason", async () => {
        const { push, read, get } = makeApp();
        assert.strictEqual((await push(liveAndEnded())).status, 204);
        const { receivedAt } = (await read()).body;
        const res = await get("builds");
        assert.strictEqual(res.status, 200);
        const { serverNow, ...rest } = res.body;
        assert.isAtLeast(Date.parse(serverNow), Date.parse(receivedAt));
        assert.deepEqual(rest, {
          inFlight: [
            {
              runId: LIVE_RUN,
              repo: "playola-radio/playola",
              title: "014 Recorded shows",
              outcome: null,
              live: { label: "Needs you", role: "attention" },
              startedAt: "2026-11-27T16:15:00.000Z",
              lastEventAt: "2026-11-28T01:55:12.301Z",
              prs: [
                {
                  position: 1,
                  outcome: "opened",
                  pullRequest: {
                    number: 1172,
                    url: "https://github.com/playola-radio/playola/pull/1172",
                  },
                },
              ],
            },
          ],
          ended: [
            {
              runId: ENDED_RUN,
              repo: "playola-radio/marge-web",
              title: "003 Pr reviewer read",
              outcome: "abandoned",
              live: null,
              startedAt: "2026-11-23T18:32:00.000Z",
              lastEventAt: "2026-11-24T17:20:05.120Z",
              prs: [
                { position: 1, outcome: "merged", pullRequest: null },
                {
                  position: 2,
                  outcome: "merged",
                  pullRequest: { number: 25, url: prUrl(25) },
                },
                { position: 3, outcome: "not_opened", pullRequest: null },
              ],
            },
          ],
          truncated: false,
          snapshotReceivedAt: receivedAt,
        });
      });

      it("orders builds in flight by the report, whatever order their events came in", async () => {
        const { push, get } = makeApp();
        const [running, newer, older, unseen] = [1, 2, 3, 4].map((n) =>
          uuid(20_000 + n),
        );
        await push(
          syncOf(
            [
              status(running, { status: "running" }),
              status(newer, { lastEventAt: "2026-11-21T18:00:00Z" }),
              status(older, { lastEventAt: "2026-11-21T17:00:00Z" }),
              status(unseen),
            ],
            [
              event(running, "2026-11-01T10:00:00Z"),
              event(newer, "2026-11-02T10:00:00Z"),
              event(older, "2026-11-03T10:00:00Z"),
            ],
          ),
        );
        const { inFlight } = (await get("builds")).body;
        assert.deepEqual(runIds(inFlight), [older, newer, running]);
      });

      it("orders ended builds by newest start, then by runId, highest first", async () => {
        const { push, get } = makeApp();
        const at = "2026-11-01T10:00:00Z";
        await push(
          syncOf(
            [],
            [
              event(uuid(1), "2026-11-02T10:00:00Z"),
              event(uuid(2), at),
              event(uuid(3), at),
              event(uuid(2), "2026-11-20T10:00:00Z"),
            ],
          ),
        );
        const { ended } = (await get("builds")).body;
        assert.deepEqual(runIds(ended), [1, 3, 2].map(uuid));
      });

      it("sends the newest 100 of 101 ended builds, and says so, without counting those in flight", async () => {
        const { push, get } = makeApp();
        const ended = endedBuilds(101);
        const oldest = event(LIVE_RUN, "2026-01-01T10:00:00Z");
        await push(syncOf([status(LIVE_RUN)], [oldest, ...ended]));
        const { body } = await get("builds");
        assert.deepEqual(runIds(body.ended), runIds(ended.slice(1)).reverse());
        assert.isTrue(body.truncated);
        assert.deepEqual(runIds(body.inFlight), [LIVE_RUN]);
      });

      it("sends all of exactly 100 ended builds, beside one in flight", async () => {
        const { push, get } = makeApp();
        const inFlight = event(LIVE_RUN, "2026-11-30T10:00:00Z");
        await push(syncOf([status(LIVE_RUN)], [inFlight, ...endedBuilds(100)]));
        const { body } = await get("builds");
        assert.lengthOf(body.ended, 100);
        assert.isFalse(body.truncated);
        assert.deepEqual(runIds(body.inFlight), [LIVE_RUN]);
      });

      it("counts a build the report calls done, without design finished, as ended with no outcome", async () => {
        const { push, get } = makeApp();
        await push(
          syncOf(
            [status(ENDED_RUN, { status: "done" })],
            [event(ENDED_RUN, "2026-11-01T10:00:00Z")],
          ),
        );
        const { inFlight, ended } = (await get("builds")).body;
        assert.deepEqual(inFlight, []);
        assert.lengthOf(ended, 1);
        assert.deepInclude(ended[0], {
          runId: ENDED_RUN,
          outcome: null,
          live: null,
        });
      });

      it("counts a finished build still in the report as ended", async () => {
        const { push, get } = makeApp();
        await push(
          syncOf(
            [status(ENDED_RUN)],
            [
              event(ENDED_RUN, "2026-11-01T10:00:00Z"),
              event(ENDED_RUN, "2026-11-01T11:00:00Z", {
                type: "design finished",
              }),
            ],
          ),
        );
        const { inFlight, ended } = (await get("builds")).body;
        assert.deepEqual(inFlight, []);
        assert.lengthOf(ended, 1);
        assert.deepInclude(ended[0], { outcome: "finished", live: null });
      });
    });

    describe("GET /v1/factory/builds/:runId", () => {
      for (const runId of ["nope", ENDED_RUN.toUpperCase()]) {
        it(`answers 400 to ${runId}, before reading anything`, async () => {
          const kv = new MemoryKV();
          const history = new MemoryFactoryHistory();
          let reads = 0;
          kv.get = async () => {
            reads += 1;
            return null;
          };
          history.getRunEvents = async () => {
            reads += 1;
            return [];
          };
          const { get } = makeApp({ kv, history });
          const res = await get(`builds/${runId}`);
          assert.strictEqual(res.status, 400);
          assert.deepEqual(res.body, { error: "invalid_run_id" });
          assert.strictEqual(reads, 0);
        });
      }

      it("answers 404 to an unknown run, and to one only the report has", async () => {
        const { push, get } = makeApp();
        const reportOnly = uuid(1);
        await push(
          syncOf(
            [status(reportOnly)],
            [event(ENDED_RUN, "2026-11-01T10:00:00Z")],
          ),
        );
        for (const runId of [reportOnly, uuid(2)]) {
          const res = await get(`builds/${runId}`);
          assert.strictEqual(res.status, 404);
          assert.deepEqual(res.body, { error: "not_found" });
        }
      });

      it("answers a build in flight, with the report's reason", async () => {
        const { push, read, get } = makeApp();
        const sent = liveAndEnded();
        await push(sent);
        const { receivedAt } = (await read()).body;
        const res = await get(`builds/${LIVE_RUN}`);
        assert.strictEqual(res.status, 200);
        const { serverNow, ...rest } = res.body;
        assert.isAtLeast(Date.parse(serverNow), Date.parse(receivedAt));
        assert.deepEqual(rest, {
          answers: [],
          build: {
            runId: LIVE_RUN,
            repo: "playola-radio/playola",
            title: "014 Recorded shows",
            outcome: null,
            live: {
              label: "Needs you",
              role: "attention",
              reason: "Reviews answered. Ready for you to merge.",
              ownerBlocker: null,
            },
            startedAt: "2026-11-27T16:15:00.000Z",
            lastEventAt: "2026-11-28T01:55:12.301Z",
            prs: [
              {
                position: 1,
                outcome: "opened",
                pullRequest: {
                  number: 1172,
                  url: "https://github.com/playola-radio/playola/pull/1172",
                },
                searchUrl: null,
              },
            ],
          },
          events: [
            {
              id: sent.events[1].id,
              at: "2026-11-28T01:55:12.301Z",
              pr: 1,
              type: "pr opened",
            },
            {
              id: sent.events[0].id,
              at: "2026-11-27T16:15:00.000Z",
              pr: null,
              type: "design claimed",
            },
          ],
          snapshotReceivedAt: receivedAt,
        });
      });

      it("answers an ended build, its events newest first and one time's in reverse build order", async () => {
        const { push, read, get } = makeApp();
        const sent = liveAndEnded();
        await push(sent);
        const { receivedAt } = (await read()).body;
        const res = await get(`builds/${ENDED_RUN}`);
        assert.strictEqual(res.status, 200);
        const { serverNow, ...rest } = res.body;
        assert.isAtLeast(Date.parse(serverNow), Date.parse(receivedAt));
        const [claimed, merged1, merged2, started3, abandoned] =
          sent.events.slice(2);
        assert.deepEqual(rest, {
          answers: [],
          build: {
            runId: ENDED_RUN,
            repo: "playola-radio/marge-web",
            title: "003 Pr reviewer read",
            outcome: "abandoned",
            live: null,
            startedAt: "2026-11-23T18:32:00.000Z",
            lastEventAt: "2026-11-24T17:20:05.120Z",
            prs: [
              {
                position: 1,
                outcome: "merged",
                pullRequest: null,
                searchUrl:
                  "https://github.com/playola-radio/marge-web/pulls?q=is%3Apr+head%3Afactory%2F003-pr-reviewer-read%2Fpr-1",
              },
              {
                position: 2,
                outcome: "merged",
                pullRequest: { number: 25, url: prUrl(25) },
                searchUrl: null,
              },
              {
                position: 3,
                outcome: "not_opened",
                pullRequest: null,
                searchUrl: null,
              },
            ],
          },
          events: [abandoned, started3, merged2, merged1, claimed].map(
            ({ id, at, pr, type }: Json) => ({
              id,
              at: new Date(at).toISOString(),
              pr,
              type,
            }),
          ),
          snapshotReceivedAt: receivedAt,
        });
      });

      it("answers a build that was only ever refused for space, with no report stored", async () => {
        const { history, get } = makeApp();
        await history.record(
          [],
          [
            {
              id: uuid(1),
              runId: ENDED_RUN,
              at: "2026-11-01T10:00:00.000Z",
              repo: "playola-radio/marge-web",
              design: "003-pr-reviewer-read",
              pr: null,
              type: REFUSED,
              details: {},
              artifactId: null,
            },
          ],
        );
        const { status: code, body } = await get(`builds/${ENDED_RUN}`);
        assert.strictEqual(code, 200);
        assert.deepInclude(body.build, { outcome: null, live: null, prs: [] });
        assert.lengthOf(body.events, 1);
        assert.isNull(body.snapshotReceivedAt);
      });
    });
  });

  describe("repos and add requests", () => {
    const MINUTE = 60_000;
    const WATCHED = "playola-radio/playola-radio-ios";
    const reqId = (n: number) =>
      `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

    const requirements = [
      {
        id: "marge_watson_push",
        title: "Push access",
        description: "marge-watson can push branches and open pull requests.",
        scope: "github",
      },
      {
        id: "qa_section",
        title: "QA section",
        description: "A “## QA” section in CLAUDE.md or AGENTS.md.",
        scope: "repo",
      },
    ];
    const watched = {
      repo: WATCHED,
      base: "develop",
      baseSha: "9c1e7b2",
      checkedAt: "2026-12-03T18:39:10.000Z",
      checks: [
        {
          requirementId: "marge_watson_push",
          status: "pass",
          detail: null,
          step: null,
        },
        {
          requirementId: "qa_section",
          status: "fail",
          detail: "CLAUDE.md on develop has no “## QA” section.",
          step: null,
        },
      ],
      fixPrompt: "You are working in playola-radio/playola-radio-ios.\n\n…",
    };
    const results: Record<string, Json> = {
      not_added: {
        outcome: "not_added",
        base: "main",
        baseSha: "7d41c0e",
        checkedAt: "2026-12-03T16:41:52.000Z",
        checks: watched.checks,
        fixPrompt: "Fix the QA section.",
      },
      added: {
        outcome: "added",
        base: "main",
        baseSha: "7d41c0e",
        checkedAt: "2026-12-03T16:41:52.000Z",
        checks: watched.checks.map((c) => ({
          ...c,
          status: "pass",
          detail: null,
        })),
        fixPrompt: null,
      },
      cannot_open: {
        outcome: "cannot_open",
        base: null,
        baseSha: null,
        checkedAt: null,
        checks: [],
        fixPrompt: null,
      },
    };

    /** A push from a factory that knows about requirements, with these answers. */
    const connected = (onboardResults: Json[] = []): Json => {
      const body = validSync();
      body.catalog.requirements = requirements;
      body.snapshot.repos = [watched];
      body.onboardResults = onboardResults;
      return body;
    };

    const stored = (n: number, over: Partial<OnboardRequest> = {}) =>
      ({
        id: reqId(n),
        repo: `playola-radio/repo-${n}`,
        greptileInstalled: false,
        sentAt: ago(MINUTE),
        result: null,
        ...over,
      }) as OnboardRequest;

    async function seed(kv: MemoryKV, requests: OnboardRequest[]) {
      await kv.put(ONBOARD_REQUESTS_KEY, JSON.stringify(requests), 600);
    }

    async function storedRequests(kv: MemoryKV): Promise<OnboardRequest[]> {
      return JSON.parse((await kv.get(ONBOARD_REQUESTS_KEY)) ?? "[]");
    }

    const waiting = ({
      id,
      repo,
      greptileInstalled,
      sentAt,
    }: OnboardRequest) => ({
      id,
      repo,
      greptileInstalled,
      sentAt,
    });

    describe("POST /v1/factory/sync", () => {
      it("answers 204 when nothing waits", async () => {
        const kv = new MemoryKV();
        await seed(kv, [
          stored(1, {
            result: results.cannot_open as OnboardRequest["result"],
          }),
        ]);
        const { push } = makeApp({ kv });
        const res = await push(connected());
        assert.strictEqual(res.status, 204);
        assert.strictEqual(res.text, "");
      });

      it("answers 200 listing the waiting requests, oldest first", async () => {
        const kv = new MemoryKV();
        const newer = stored(1, { sentAt: ago(MINUTE) });
        const older = stored(2, {
          sentAt: ago(5 * MINUTE),
          greptileInstalled: true,
        });
        await seed(kv, [newer, older]);
        const { push } = makeApp({ kv });
        for (const body of [connected(), validSync()]) {
          const res = await push(body);
          assert.strictEqual(res.status, 200);
          assert.deepEqual(res.body, {
            onboardRequests: [waiting(older), waiting(newer)],
            ownerAnswers: [],
          });
        }
      });

      it("doesn't list a request 15 minutes old", async () => {
        const kv = new MemoryKV();
        await seed(kv, [stored(1, { sentAt: ago(15 * MINUTE) })]);
        const { push } = makeApp({ kv });
        assert.strictEqual((await push(connected())).status, 204);
      });

      it("stores an answer, however late, and stops listing it", async () => {
        const kv = new MemoryKV();
        const late = stored(1, { sentAt: ago(20 * MINUTE) });
        const open = stored(2);
        await seed(kv, [open, late]);
        const { push } = makeApp({ kv });
        const res = await push(
          connected([
            { id: reqId(1), ...results.not_added },
            { id: reqId(2), ...results.added },
          ]),
        );
        assert.strictEqual(res.status, 204);
        assert.deepEqual(await storedRequests(kv), [
          { ...open, result: results.added },
          { ...late, result: results.not_added },
        ] as Json[]);
      });

      it("stores the answer before the latest state, and rewrites requests only when one changed", async () => {
        const kv = new MemoryKV();
        await seed(kv, [stored(1)]);
        const puts: string[] = [];
        const put = kv.put.bind(kv);
        kv.put = async (key, val, ttl) => {
          puts.push(key);
          await put(key, val, ttl);
        };
        const { push } = makeApp({ kv });
        await push(connected([{ id: reqId(1), ...results.cannot_open }]));
        assert.deepEqual(puts, [ONBOARD_REQUESTS_KEY, "factory:snapshot"]);
        puts.length = 0;
        await push(connected([{ id: reqId(1), ...results.added }]));
        assert.deepEqual(puts, ["factory:snapshot"]);
      });

      it("stores no answer when storing history fails", async () => {
        const kv = new MemoryKV();
        await seed(kv, [stored(1)]);
        const history = new MemoryFactoryHistory();
        history.record = async () => {
          throw new Error("database unreachable");
        };
        const { push } = makeApp({ kv, history });
        const res = await push(connected([{ id: reqId(1), ...results.added }]));
        assert.strictEqual(res.status, 500);
        assert.isNull((await storedRequests(kv))[0].result);
      });
    });

    describe("auth and failures", () => {
      const calls: Array<
        [
          string,
          (
            app: ReturnType<typeof makeApp>,
            auth?: string | null,
          ) => request.Test,
        ]
      > = [
        ["GET repos", (app, auth) => app.get("repos", auth)],
        [
          "POST repo-checks",
          (app, auth) =>
            app.post(
              "repo-checks",
              { address: "owner/name", greptileInstalled: false },
              auth,
            ),
        ],
        [
          "GET repo-checks/:id",
          (app, auth) => app.get(`repo-checks/${reqId(1)}`, auth),
        ],
      ];
      for (const [name, call] of calls) {
        it(`refuses ${name} with no token, and with the factory token`, async () => {
          const app = makeApp();
          for (const auth of [null, `Bearer ${FACTORY_TOKEN}`]) {
            const res = await call(app, auth);
            assert.strictEqual(res.status, 401);
            assert.deepEqual(res.body, { error: "unauthorized" });
          }
        });

        it(`answers 500 to ${name} when the kv store throws`, async () => {
          const kv = new MemoryKV();
          kv.get = async () => {
            throw new Error("database unreachable");
          };
          const res = await call(makeApp({ kv }));
          assert.strictEqual(res.status, 500);
          assert.deepEqual(res.body, { error: "internal_error" });
        });
      }
    });

    describe("GET /v1/factory/repos", () => {
      it("answers nulls and [] on a new marge", async () => {
        const { get } = makeApp();
        const before = Date.now();
        const res = await get("repos");
        assert.strictEqual(res.status, 200);
        assert.deepEqual(Object.keys(res.body).sort(), [
          "receivedAt",
          "recentChecks",
          "repos",
          "requirements",
          "serverNow",
        ]);
        assert.include(res.body, {
          requirements: null,
          repos: null,
          receivedAt: null,
        });
        assert.deepEqual(res.body.recentChecks, []);
        assert.isAtLeast(Date.parse(res.body.serverNow), before - 1);
      });

      it("answers nulls after a push from a factory that predates requirements", async () => {
        const { push, get } = makeApp();
        await push(validSync());
        const res = await get("repos");
        assert.include(res.body, { requirements: null, repos: null });
        assert.isString(res.body.receivedAt);
      });

      it("answers the requirements and repos exactly as sent", async () => {
        const { push, get, read } = makeApp();
        const body = connected();
        await push(body);
        const res = await get("repos");
        assert.deepEqual(res.body.requirements, body.catalog.requirements);
        assert.deepEqual(res.body.repos, body.snapshot.repos);
        assert.strictEqual(res.body.receivedAt, (await read()).body.receivedAt);
      });

      it("lists recent checks, newest first, with each outcome and missing", async () => {
        const kv = new MemoryKV();
        const answered = (n: number, outcome: string) =>
          stored(n, { result: results[outcome] as OnboardRequest["result"] });
        await seed(kv, [
          stored(1),
          stored(2, { sentAt: ago(16 * MINUTE) }),
          answered(3, "not_added"),
          answered(4, "added"),
          answered(5, "cannot_open"),
        ]);
        const { get } = makeApp({ kv });
        const res = await get("repos");
        const view = (n: number, outcome: string, missing = 0) => {
          const { id, repo, sentAt } = (res.body.recentChecks as Json[])[n - 1];
          assert.strictEqual(id, reqId(n));
          assert.strictEqual(repo, `playola-radio/repo-${n}`);
          return { id, repo, sentAt, outcome, missing };
        };
        assert.deepEqual(res.body.recentChecks, [
          view(1, "checking"),
          view(2, "no_answer"),
          view(3, "not_added", 1),
          view(4, "added"),
          view(5, "cannot_open"),
        ]);
      });
    });

    describe("POST /v1/factory/repo-checks", () => {
      const send = (
        app: ReturnType<typeof makeApp>,
        address: unknown = "https://github.com/playola-radio/quick-interview-editor/",
        greptileInstalled: unknown = false,
      ) => app.post("repo-checks", { address, greptileInstalled });

      it("answers 201 with the new check, and stores it first", async () => {
        const kv = new MemoryKV();
        await seed(kv, [stored(1)]);
        const app = makeApp({ kv });
        const body = connected();
        await app.push(body);
        const receivedAt = (await app.read()).body.receivedAt;
        const before = Date.now();
        const res = await send(app, undefined, true);
        const after = Date.now();
        assert.strictEqual(res.status, 201);
        const { check } = res.body;
        assert.match(
          check.id,
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        );
        assert.isAtLeast(Date.parse(check.sentAt), before);
        assert.isAtMost(Date.parse(check.sentAt), after);
        assert.deepEqual(res.body, {
          check: {
            id: check.id,
            repo: "playola-radio/quick-interview-editor",
            greptileInstalled: true,
            sentAt: check.sentAt,
            outcome: "checking",
            result: null,
          },
          requirements: body.catalog.requirements,
          receivedAt,
          serverNow: res.body.serverNow,
        });
        assert.isAtLeast(
          Date.parse(res.body.serverNow),
          Date.parse(check.sentAt),
        );
        const list = await storedRequests(kv);
        assert.deepEqual(list[0], {
          id: check.id,
          repo: "playola-radio/quick-interview-editor",
          greptileInstalled: true,
          sentAt: check.sentAt,
          result: null,
        });
        assert.strictEqual(list[1].id, reqId(1));
        const pushed = await app.push(connected());
        assert.strictEqual(pushed.status, 200);
        assert.deepEqual(
          pushed.body.onboardRequests.map((r: Json) => r.id),
          [reqId(1), check.id],
        );
      });

      it("answers 200 with the same check while the same repo, in any case, is waiting", async () => {
        const kv = new MemoryKV();
        const app = makeApp({ kv });
        await app.push(connected());
        const first = await send(app);
        const again = await send(
          app,
          "Playola-Radio/Quick-Interview-Editor",
          true,
        );
        assert.strictEqual(again.status, 200);
        assert.deepEqual(again.body.check, first.body.check);
        assert.lengthOf(await storedRequests(kv), 1);
      });

      for (const [name, over] of [
        [
          "answered",
          { result: results.cannot_open as OnboardRequest["result"] },
        ],
        ["15 minutes old", { sentAt: ago(15 * MINUTE) }],
      ] as const) {
        it(`sends a new check once the earlier one is ${name}`, async () => {
          const kv = new MemoryKV();
          await seed(kv, [
            stored(1, {
              repo: "playola-radio/quick-interview-editor",
              ...over,
            }),
          ]);
          const app = makeApp({ kv });
          await app.push(connected());
          const res = await send(app);
          assert.strictEqual(res.status, 201);
          assert.notStrictEqual(res.body.check.id, reqId(1));
          assert.lengthOf(await storedRequests(kv), 2);
        });
      }

      const invalid: Array<
        [string, (app: ReturnType<typeof makeApp>) => request.Test]
      > = [
        ["a bad address", (app) => send(app, "gitlab.com/owner/name")],
        [
          "a missing address",
          (app) => app.post("repo-checks", { greptileInstalled: false }),
        ],
        ["a non-string address", (app) => send(app, ["owner", "name"])],
        ["no body", (app) => app.post("repo-checks")],
        [
          "a body that is an array",
          (app) => app.post("repo-checks", ["owner/name"]),
        ],
        [
          "a missing greptileInstalled",
          (app) => app.post("repo-checks", { address: "owner/name" }),
        ],
        ['greptileInstalled: "yes"', (app) => send(app, "owner/name", "yes")],
        [
          "malformed JSON",
          (app) =>
            app
              .post("repo-checks")
              .set("Content-Type", "application/json")
              .send('{"address":'),
        ],
        [
          "a JSON null body",
          (app) =>
            app
              .post("repo-checks")
              .set("Content-Type", "application/json")
              .send("null"),
        ],
      ];
      for (const [name, call] of invalid) {
        it(`answers 400 invalid_address to ${name}, storing nothing`, async () => {
          const kv = new MemoryKV();
          const app = makeApp({ kv });
          await app.push(connected());
          const res = await call(app);
          assert.strictEqual(res.status, 400);
          assert.deepEqual(res.body, { error: "invalid_address" });
          assert.isNull(await kv.get(ONBOARD_REQUESTS_KEY));
        });
      }

      it("answers 409 already_watched to a watched repo in any case", async () => {
        const kv = new MemoryKV();
        const app = makeApp({ kv });
        await app.push(connected());
        const res = await send(
          app,
          "github.com/PLAYOLA-RADIO/Playola-Radio-iOS",
        );
        assert.strictEqual(res.status, 409);
        assert.deepEqual(res.body, { error: "already_watched" });
        assert.isNull(await kv.get(ONBOARD_REQUESTS_KEY));
      });

      it("answers 409 not_connected before requirements arrive", async () => {
        const kv = new MemoryKV();
        const app = makeApp({ kv });
        for (const before of [null, validSync()]) {
          if (before) await app.push(before);
          const res = await send(app);
          assert.strictEqual(res.status, 409);
          assert.deepEqual(res.body, { error: "not_connected" });
        }
        assert.isNull(await kv.get(ONBOARD_REQUESTS_KEY));
      });
    });

    describe("GET /v1/factory/repo-checks/:id", () => {
      async function check(sent: OnboardRequest, pushFirst = true) {
        const kv = new MemoryKV();
        await seed(kv, [sent]);
        const app = makeApp({ kv });
        if (pushFirst) await app.push(connected());
        return app.get(`repo-checks/${sent.id}`);
      }

      it("answers a check still checking, with the requirements and times", async () => {
        const sent = stored(1, { greptileInstalled: true });
        const res = await check(sent);
        assert.strictEqual(res.status, 200);
        assert.deepEqual(res.body.check, {
          ...waiting(sent),
          outcome: "checking",
          result: null,
        });
        assert.deepEqual(res.body.requirements, requirements);
        assert.isString(res.body.receivedAt);
        assert.isString(res.body.serverNow);
      });

      it("answers requirements and receivedAt null before any push", async () => {
        const res = await check(stored(1), false);
        assert.include(res.body, { requirements: null, receivedAt: null });
      });

      for (const outcome of ["not_added", "added"]) {
        it(`answers ${outcome} with its result, less the outcome`, async () => {
          const result = results[outcome];
          const res = await check(
            stored(1, { result: result as OnboardRequest["result"] }),
          );
          const rest = { ...result };
          delete rest.outcome;
          assert.strictEqual(res.body.check.outcome, outcome);
          assert.deepEqual(res.body.check.result, rest);
        });
      }

      it("answers cannot_open with result: null", async () => {
        const res = await check(
          stored(1, {
            result: results.cannot_open as OnboardRequest["result"],
          }),
        );
        assert.strictEqual(res.body.check.outcome, "cannot_open");
        assert.isNull(res.body.check.result);
      });

      it("answers no_answer at 15 minutes with result: null", async () => {
        const res = await check(stored(1, { sentAt: ago(15 * MINUTE) }));
        assert.strictEqual(res.body.check.outcome, "no_answer");
        assert.isNull(res.body.check.result);
      });

      it("answers 404 to an unknown id, a non-UUID and a request over 7 days old", async () => {
        const kv = new MemoryKV();
        await seed(kv, [
          stored(1, { sentAt: ago(7 * 24 * 60 * MINUTE + 1000) }),
        ]);
        const { get } = makeApp({ kv });
        for (const id of [reqId(1), reqId(2), "abc", reqId(2).toUpperCase()]) {
          const res = await get(`repo-checks/${id}`);
          assert.strictEqual(res.status, 404);
          assert.deepEqual(res.body, { error: "not_found" });
        }
      });
    });
  });

  describe("owner answers", () => {
    const RUN = "98093cbb-16c0-43a9-b026-cc9b1d91c47a";
    const BLOCKER = { design: "014-recorded-shows", pr: 2 };
    const MINUTE = 60_000;
    const answerId = (n: number) =>
      `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

    const blocked = (results: Json[] = []): Json => {
      const body = validSync();
      body.snapshot.builds[0].ownerBlocker = BLOCKER;
      body.answerResults = results;
      return body;
    };
    const storedAnswer = (n: number, over: Partial<OwnerAnswer> = {}) =>
      ({
        id: answerId(n),
        runId: RUN,
        repo: "playola-radio/playola",
        design: BLOCKER.design,
        pr: BLOCKER.pr,
        text: `Answer ${n}`,
        author: { name: "Owner", email: "owner@example.com" },
        sentAt: ago(MINUTE),
        result: null,
        ...over,
      }) as OwnerAnswer;
    const seed = (kv: MemoryKV, answers: OwnerAnswer[]) =>
      kv.put(OWNER_ANSWERS_KEY, JSON.stringify(answers), 600);
    const stored = async (kv: MemoryKV): Promise<OwnerAnswer[]> =>
      JSON.parse((await kv.get(OWNER_ANSWERS_KEY)) ?? "[]");
    const commit = (n: number) => ({
      id: answerId(n),
      outcome: "committed",
      branch: "factory/014-recorded-shows/pr-2",
      commitSha: "b".repeat(40),
      committedAt: "2026-12-09T10:00:00.000Z",
    });

    describe("POST /v1/factory/sync", () => {
      it("answers 200 with onboardRequests: [] when only an answer waits", async () => {
        const kv = new MemoryKV();
        await seed(kv, [storedAnswer(1)]);
        const { push } = makeApp({ kv });
        const res = await push(blocked());
        assert.strictEqual(res.status, 200);
        assert.deepEqual(res.body, {
          onboardRequests: [],
          ownerAnswers: [
            {
              id: answerId(1),
              runId: RUN,
              design: BLOCKER.design,
              pr: BLOCKER.pr,
              text: "Answer 1",
              author: { name: "Owner", email: "owner@example.com" },
              sentAt: (await stored(kv))[0].sentAt,
            },
          ],
        });
      });

      it("leaves out answers with a result or older than 15 minutes", async () => {
        const kv = new MemoryKV();
        await seed(kv, [
          storedAnswer(1, { sentAt: ago(15 * MINUTE) }),
          storedAnswer(2),
        ]);
        const { push } = makeApp({ kv });
        const res = await push(blocked([commit(2)]));
        assert.strictEqual(res.status, 204);
      });

      it("applies answerResults to the stored answer", async () => {
        const kv = new MemoryKV();
        await seed(kv, [storedAnswer(1)]);
        const { push } = makeApp({ kv });
        await push(blocked([commit(1)]));
        const [answer] = await stored(kv);
        assert.strictEqual(answer.result?.outcome, "committed");
        assert.lengthOf(await stored(kv), 1);
      });
    });

    describe("POST /v1/factory/builds/:runId/answers", () => {
      async function ready() {
        const app = makeApp();
        await app.push(blocked());
        return app;
      }

      it("stores the answer with the snapshot's design, pr and repo and the signed-in author", async () => {
        const { post, kv } = await ready();
        const res = await post(`builds/${RUN}/answers`, {
          text: "  Use the blue one.  ",
          design: "999-evil",
          repo: "evil/repo",
        });
        assert.strictEqual(res.status, 201);
        assert.deepInclude(res.body.answer, {
          text: "Use the blue one.",
          author: { name: "Owner", email: "owner@example.com" },
          status: "sending",
          branch: null,
          commitSha: null,
          committedAt: null,
          branchUrl: null,
          commitUrl: null,
        });
        assert.match(res.body.answer.id, /^[0-9a-f-]{36}$/);
        const [row] = await stored(kv);
        assert.deepInclude(row, {
          runId: RUN,
          repo: "playola-radio/playola",
          design: BLOCKER.design,
          pr: BLOCKER.pr,
          result: null,
        });
      });

      it("hands the stored answer to the next sync", async () => {
        const { post, push } = await ready();
        const created = await post(`builds/${RUN}/answers`, { text: "Yes" });
        const res = await push(blocked());
        assert.strictEqual(res.status, 200);
        assert.deepEqual(res.body.onboardRequests, []);
        assert.strictEqual(res.body.ownerAnswers[0].id, created.body.answer.id);
      });

      it("answers 400 invalid_run_id for a non-uuid", async () => {
        const { post } = await ready();
        const res = await post("builds/abc/answers", { text: "Yes" });
        assert.strictEqual(res.status, 400);
        assert.deepEqual(res.body, { error: "invalid_run_id" });
      });

      for (const [name, body] of [
        ["a missing body", undefined],
        ["a number", { text: 5 }],
        ["blank text", { text: "   " }],
        ["16001 characters", { text: "a".repeat(16001) }],
      ] as const) {
        it(`answers 400 invalid_answer for ${name}`, async () => {
          const { post, kv } = await ready();
          const res = await post(`builds/${RUN}/answers`, body);
          assert.strictEqual(res.status, 400);
          assert.deepEqual(res.body, { error: "invalid_answer" });
          assert.isNull(await kv.get(OWNER_ANSWERS_KEY));
        });
      }

      it("accepts exactly 16000 characters", async () => {
        const { post } = await ready();
        const res = await post(`builds/${RUN}/answers`, {
          text: "a".repeat(16000),
        });
        assert.strictEqual(res.status, 201);
      });

      it("answers 400 invalid_answer for malformed JSON", async () => {
        const { post } = await ready();
        const res = await post(`builds/${RUN}/answers`)
          .set("Content-Type", "application/json")
          .send("{nope");
        assert.strictEqual(res.status, 400);
        assert.deepEqual(res.body, { error: "invalid_answer" });
      });

      it("answers 409 not_waiting for a build with no ownerBlocker", async () => {
        const { post, push } = makeApp();
        await push(validSync());
        const res = await post(`builds/${RUN}/answers`, { text: "Yes" });
        assert.strictEqual(res.status, 409);
        assert.deepEqual(res.body, { error: "not_waiting" });
      });

      it("answers 409 not_waiting for an unknown run and before any push", async () => {
        const { post } = makeApp();
        const res = await post(`builds/${RUN}/answers`, { text: "Yes" });
        assert.strictEqual(res.status, 409);
        assert.deepEqual(res.body, { error: "not_waiting" });
      });

      it("answers 409 already_pending while an answer is sending", async () => {
        const { post } = await ready();
        await post(`builds/${RUN}/answers`, { text: "One" });
        const res = await post(`builds/${RUN}/answers`, { text: "Two" });
        assert.strictEqual(res.status, 409);
        assert.deepEqual(res.body, { error: "already_pending" });
      });

      it("allows a new answer once the last has a result or went unanswered", async () => {
        const kv = new MemoryKV();
        await seed(kv, [
          storedAnswer(1, { result: commit(1) }),
          storedAnswer(2, { sentAt: ago(16 * MINUTE) }),
        ]);
        const { post, push } = makeApp({ kv });
        await push(blocked());
        const res = await post(`builds/${RUN}/answers`, { text: "Again" });
        assert.strictEqual(res.status, 201);
        assert.lengthOf(await stored(kv), 3);
      });

      it("answers 401 without a marge token", async () => {
        const { post } = await ready();
        const res = await post(`builds/${RUN}/answers`, { text: "Yes" }, null);
        assert.strictEqual(res.status, 401);
      });
    });

    describe("GET /v1/factory/snapshot", () => {
      it("answers {} when nothing is stored", async () => {
        const { push, read } = makeApp();
        await push(blocked());
        assert.deepEqual((await read()).body.answers, {});
      });

      it("adds a waiting build's newest answer, leaving the rest as reported", async () => {
        const kv = new MemoryKV();
        await seed(kv, [
          storedAnswer(1, { sentAt: ago(30 * MINUTE), result: commit(1) }),
          storedAnswer(2, { sentAt: ago(2 * MINUTE) }),
        ]);
        const { push, read } = makeApp({ kv });
        const body = blocked();
        await push(body);
        const res = await read();
        const { sentAt } = (await stored(kv))[1];
        assert.deepEqual(res.body.answers, {
          [RUN]: {
            id: answerId(2),
            text: "Answer 2",
            author: { name: "Owner", email: "owner@example.com" },
            sentAt,
            status: "sending",
            branch: null,
            commitSha: null,
            committedAt: null,
            branchUrl: null,
            commitUrl: null,
          },
        });
        assert.deepEqual(res.body.catalog, body.catalog);
        assert.deepEqual(res.body.snapshot, body.snapshot);
        const report = JSON.parse((await kv.get(FACTORY_SNAPSHOT_KEY))!);
        assert.strictEqual(res.body.receivedAt, report.receivedAt);
      });

      it("has no key for a build without ownerBlocker, nor for a complete one", async () => {
        const kv = new MemoryKV();
        await seed(kv, [storedAnswer(1)]);
        const { push, read } = makeApp({ kv });
        await push(validSync());
        assert.deepEqual((await read()).body.answers, {});

        const complete = blocked();
        complete.snapshot.builds[0].status = "done";
        await push(complete);
        assert.deepEqual((await read()).body.answers, {});
      });
    });

    describe("GET /v1/factory/builds/:runId", () => {
      const withHistory = async (kv: MemoryKV) => {
        const app = makeApp({ kv });
        const body = blocked();
        await app.push(body);
        return app;
      };

      it("shows the ownerBlocker and this run's answers, newest first, with links", async () => {
        const kv = new MemoryKV();
        await seed(kv, [
          storedAnswer(1, { sentAt: ago(30 * MINUTE), result: commit(1) }),
          storedAnswer(2, { sentAt: ago(2 * MINUTE) }),
          storedAnswer(3, { runId: answerId(500) }),
        ]);
        const { get } = await withHistory(kv);
        const res = await get(`builds/${RUN}`);
        assert.strictEqual(res.status, 200);
        assert.deepEqual(res.body.build.live.ownerBlocker, BLOCKER);
        assert.deepEqual(
          res.body.answers.map((a: Json) => [a.id, a.status]),
          [
            [answerId(2), "sending"],
            [answerId(1), "committed"],
          ],
        );
        assert.deepInclude(res.body.answers[1], {
          branch: "factory/014-recorded-shows/pr-2",
          commitSha: "b".repeat(40),
          committedAt: "2026-12-09T10:00:00.000Z",
          branchUrl:
            "https://github.com/playola-radio/playola/tree/factory/014-recorded-shows/pr-2",
          commitUrl: `https://github.com/playola-radio/playola/commit/${"b".repeat(40)}`,
        });
        assert.notProperty(res.body.answers[0], "result");
        assert.notProperty(res.body.answers[0], "repo");
      });

      it("leaves the builds list unchanged", async () => {
        const kv = new MemoryKV();
        await seed(kv, [storedAnswer(1)]);
        const { get } = await withHistory(kv);
        const res = await get("builds");
        assert.deepEqual(res.body.inFlight[0].live, {
          label: "Needs you",
          role: "attention",
        });
        assert.notProperty(res.body, "answers");
      });
    });
  });
});
