import { assert } from "chai";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { QueryTypes, Sequelize } from "sequelize";
import {
  MemoryFactoryHistory,
  PostgresFactoryHistory,
  type FactoryHistory,
  type RunEvent,
} from "./index.js";
import type { FactoryArtifact, FactoryEvent } from "../factorySync/index.js";

const require = createRequire(import.meta.url);
const migration =
  require("../../db/migrations/20261122000000-factory-history.cjs") as {
    up: (qi: unknown, S: typeof Sequelize) => Promise<void>;
  };

const artifact = (over: Partial<FactoryArtifact> = {}): FactoryArtifact => ({
  id: "0969de36-50de-4b61-9340-408a40d162ae",
  kind: "pr_report",
  at: "2026-11-21T18:34:04.801Z",
  body: {
    implementation: { summary: "built it" },
    gate: {},
    pullRequest: {},
    review: {},
  },
  ...over,
});

const event = (over: Partial<FactoryEvent> = {}): FactoryEvent => ({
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
  ...over,
});

/** A readable, valid lower-case UUID: run 1, run 2, ... */
const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** The reads, checked against both stores. Every test starts with empty history. */
function describeReads(emptyHistory: () => Promise<FactoryHistory>) {
  const REFUSED = "build refused for space";
  let history: FactoryHistory;
  let lastId: number;

  beforeEach(async () => {
    history = await emptyHistory();
    lastId = 0;
  });

  const add = async (run: number, at: string, over: Partial<FactoryEvent>) => {
    const id = uuid(++lastId);
    await history.record(
      [],
      [event({ id, runId: uuid(run), at, artifactId: null, ...over })],
    );
    return id;
  };
  const addReport = async (
    type: string,
    over: Partial<FactoryArtifact> = {},
  ) => {
    const id = uuid(++lastId);
    const report = artifact({ id: uuid(1000 + lastId), ...over });
    await history.record(
      [report],
      [event({ id, runId: uuid(1), type, artifactId: report.id })],
    );
    return id;
  };
  const list = (inFlight: number[], endedLimit: number) =>
    history.listRunEvents({ inFlightIds: inFlight.map(uuid), endedLimit });
  const ids = (events: RunEvent[]) => events.map((e) => e.id).sort();
  const runs = (events: RunEvent[]) =>
    [...new Set(events.map((e) => e.runId))].sort();

  it("lists every event of an in-flight run and of the newest ended runs, leaving out older ones past endedLimit", async () => {
    const inFlight = [
      await add(1, "2026-11-01T10:00:00.000Z", { type: "design claimed" }),
      await add(1, "2026-11-20T10:00:00.000Z", { type: "pr started" }),
    ];
    await add(2, "2026-11-02T10:00:00.000Z", { type: "design claimed" });
    await add(2, "2026-11-25T10:00:00.000Z", { type: "design finished" });
    const newest = [
      await add(3, "2026-11-04T10:00:00.000Z", { type: "design claimed" }),
      await add(3, "2026-11-04T11:00:00.000Z", { type: "pr started" }),
      await add(4, "2026-11-03T10:00:00.000Z", { type: "design claimed" }),
    ];
    assert.deepEqual(ids(await list([1], 2)), [...inFlight, ...newest].sort());
  });

  for (const type of ["design finished", "design abandoned"]) {
    it(`counts an in-flight id with a "${type}" event against endedLimit`, async () => {
      await add(1, "2026-11-03T10:00:00.000Z", { type: "design claimed" });
      await add(1, "2026-11-04T10:00:00.000Z", { type });
      await add(2, "2026-11-02T10:00:00.000Z", { type: "design claimed" });
      assert.deepEqual(runs(await list([1], 1)), [uuid(1)]);
    });
  }

  it("returns only ended runs when no run is in flight", async () => {
    await add(1, "2026-11-01T10:00:00.000Z", { type: "design claimed" });
    await add(2, "2026-11-02T10:00:00.000Z", { type: "design claimed" });
    assert.deepEqual(runs(await list([], 1)), [uuid(2)]);
    assert.deepEqual(runs(await list([], 2)), [uuid(1), uuid(2)]);
  });

  it("cuts ended runs that start together by runId, highest first", async () => {
    const at = "2026-11-01T10:00:00.000Z";
    for (const run of [2, 3, 1]) await add(run, at, { type: "pr started" });
    assert.deepEqual(runs(await list([], 1)), [uuid(3)]);
    assert.deepEqual(runs(await list([], 2)), [uuid(2), uuid(3)]);
  });

  it("counts a run starting at …04Z as older than one starting at …04.500Z", async () => {
    await add(2, "2026-11-01T10:00:04Z", { type: "pr started" });
    await add(1, "2026-11-01T10:00:04.500Z", { type: "pr started" });
    assert.deepEqual(runs(await list([], 1)), [uuid(1)]);
  });

  it("leaves out a refusal-only run when ended, before endedLimit, and keeps it when in flight", async () => {
    await add(1, "2026-11-02T10:00:00.000Z", { type: REFUSED, pr: null });
    await add(1, "2026-11-02T10:30:00.000Z", { type: REFUSED, pr: null });
    await add(2, "2026-11-01T10:00:00.000Z", { type: "design claimed" });
    assert.deepEqual(runs(await list([], 1)), [uuid(2)]);
    assert.deepEqual(runs(await list([1], 1)), [uuid(1), uuid(2)]);
  });

  it("keeps a run refused partway, with its refusals", async () => {
    const expected = [
      await add(1, "2026-11-02T10:00:00.000Z", { type: "design claimed" }),
      await add(1, "2026-11-02T11:00:00.000Z", { type: REFUSED, pr: null }),
    ];
    assert.deepEqual(ids(await list([], 1)), expected.sort());
  });

  it("gets every event of one run, with the fields a read needs", async () => {
    const id = await add(1, "2026-11-02T10:00:00Z", { type: "pr started" });
    const second = await add(1, "2026-11-02T10:00:01Z", {
      type: "design finished",
      pr: null,
    });
    await add(2, "2026-11-02T10:00:00Z", { type: "pr started" });
    const events = await history.getRunEvents(uuid(1));
    assert.deepEqual(ids(events), [id, second].sort());
    assert.deepEqual(
      events.find((e) => e.id === id),
      {
        id,
        runId: uuid(1),
        at: "2026-11-02T10:00:00.000Z",
        repo: "playola-radio/playola",
        design: "014-recorded-shows",
        pr: 2,
        type: "pr started",
        pullRequestUrl: null,
      },
    );
    assert.isNull(events.find((e) => e.id === second)?.pr);
  });

  it("gets a refusal-only run, and nothing for an unknown run", async () => {
    const id = await add(1, "2026-11-02T10:00:00.000Z", { type: REFUSED });
    assert.deepEqual(ids(await history.getRunEvents(uuid(1))), [id]);
    assert.deepEqual(await history.getRunEvents(uuid(2)), []);
  });

  it("answers at as an ISO string with milliseconds, from both reads", async () => {
    await add(1, "2026-11-02T10:00:04Z", { type: "pr started" });
    await add(1, "2026-11-02T10:00:05.123456Z", { type: "pr implemented" });
    for (const events of [
      await history.getRunEvents(uuid(1)),
      await list([], 1),
    ]) {
      assert.deepEqual(events.map((e) => e.at).sort(), [
        "2026-11-02T10:00:04.000Z",
        "2026-11-02T10:00:05.123Z",
      ]);
    }
  });

  describe("pullRequestUrl", () => {
    const url = "https://github.com/playola-radio/playola/pull/812";
    const withUrl = (value: unknown): Partial<FactoryArtifact> => ({
      body: { pullRequest: { url: value } },
    });
    const stored = async () => {
      const got = await history.getRunEvents(uuid(1));
      const listed = await list([], 1);
      assert.sameDeepMembers(listed, got);
      assert.lengthOf(got, 1);
      return got[0].pullRequestUrl;
    };

    for (const type of ["pr opened", "pr merged", "pr closed"]) {
      it(`is the report's address for "${type}"`, async () => {
        await addReport(type, withUrl(url));
        assert.strictEqual(await stored(), url);
      });
    }

    const none: Array<[string, () => Promise<unknown>]> = [
      [
        "another event type",
        () => addReport("pr waiting on owner", withUrl(url)),
      ],
      [
        "another artifact kind",
        () => addReport("pr opened", { kind: "other", ...withUrl(url) }),
      ],
      [
        "no artifact",
        () => add(1, "2026-11-02T10:00:00.000Z", { type: "pr opened" }),
      ],
      [
        "a report without pullRequest",
        () => addReport("pr opened", { body: {} }),
      ],
      [
        "a report whose pullRequest is null",
        () => addReport("pr opened", { body: { pullRequest: null } }),
      ],
      [
        "a report without an address",
        () => addReport("pr opened", { body: { pullRequest: {} } }),
      ],
      ["a number for an address", () => addReport("pr opened", withUrl(812))],
      ["an object for one", () => addReport("pr opened", withUrl({ url }))],
      ["a null address", () => addReport("pr opened", withUrl(null))],
    ];
    for (const [name, store] of none) {
      it(`is null for ${name}`, async () => {
        await store();
        assert.isNull(await stored());
      });
    }
  });
}

describe("MemoryFactoryHistory reads", () => {
  describeReads(async () => new MemoryFactoryHistory());
});

describe("MemoryFactoryHistory", () => {
  it("keeps the first copy of an id it already has", async () => {
    const history = new MemoryFactoryHistory();
    await history.record([artifact()], [event()]);
    await history.record(
      [artifact({ kind: "other" })],
      [event({ type: "changed" })],
    );
    assert.strictEqual(history.artifacts.size, 1);
    assert.strictEqual(history.events.size, 1);
    assert.strictEqual(history.artifacts.get(artifact().id)?.kind, "pr_report");
    assert.strictEqual(
      history.events.get(event().id)?.type,
      "pr waiting on owner",
    );
  });
});

// Runs only when DATABASE_URL is set (e.g. against the compose Postgres):
//   DATABASE_URL=postgres://postgres:pass@127.0.0.1:5432/margedev npm test
// It builds the tables in a throwaway schema, so the real tables and the
// migration records are never touched.
const dbUrl = process.env.DATABASE_URL;
(dbUrl ? describe : describe.skip)("PostgresFactoryHistory", () => {
  const schema = `factory_history_test_${randomBytes(6).toString("hex")}`;
  let admin: Sequelize;
  let sequelize: Sequelize;
  const statements: string[] = [];

  before(async () => {
    admin = new Sequelize(dbUrl as string, {
      dialect: "postgres",
      logging: false,
    });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    sequelize = new Sequelize(dbUrl as string, {
      dialect: "postgres",
      logging: (sql: string) => {
        statements.push(sql);
      },
      dialectOptions: { options: `-c search_path=${schema}` },
    });
    await migration.up(sequelize.getQueryInterface(), Sequelize);
  });

  after(async () => {
    await sequelize.close();
    await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.close();
  });

  const selectAll = async () => {
    const artifacts = await sequelize.query(
      `SELECT id, kind, at, body FROM factory_artifacts ORDER BY id`,
      { type: QueryTypes.SELECT },
    );
    const events = await sequelize.query(
      `SELECT id, run_id, at, repo, design, pr, type, details, artifact_id FROM factory_events ORDER BY id`,
      { type: QueryTypes.SELECT },
    );
    return { artifacts, events } as {
      artifacts: Array<Record<string, unknown>>;
      events: Array<Record<string, unknown>>;
    };
  };

  it("stores an artifact and an event that points to it, every column as sent", async () => {
    const history = new PostgresFactoryHistory(sequelize);
    await history.record([artifact()], [event()]);
    const { artifacts, events } = await selectAll();
    assert.lengthOf(artifacts, 1);
    assert.strictEqual(artifacts[0].id, artifact().id);
    assert.strictEqual(artifacts[0].kind, "pr_report");
    assert.strictEqual(
      (artifacts[0].at as Date).toISOString(),
      "2026-11-21T18:34:04.801Z",
    );
    assert.deepEqual(artifacts[0].body, artifact().body);
    assert.lengthOf(events, 1);
    assert.deepInclude(events[0], {
      id: event().id,
      run_id: event().runId,
      repo: "playola-radio/playola",
      design: "014-recorded-shows",
      pr: 2,
      type: "pr waiting on owner",
      artifact_id: artifact().id,
    });
    assert.deepEqual(events[0].details, event().details);
    assert.strictEqual(
      (events[0].at as Date).toISOString(),
      "2026-11-21T18:34:04.801Z",
    );
  });

  it("stores an event with null pr and artifactId and empty details", async () => {
    const history = new PostgresFactoryHistory(sequelize);
    const id = "1d841412-1ae9-4af5-9c3d-a2e58a6099f0";
    await history.record(
      [],
      [event({ id, pr: null, artifactId: null, details: {} })],
    );
    const { events } = await selectAll();
    const row = events.find((e) => e.id === id);
    assert.deepInclude(row, { pr: null, artifact_id: null });
    assert.deepEqual(row?.details, {});
  });

  it("keeps one row each and the first content when the same ids are recorded again", async () => {
    const history = new PostgresFactoryHistory(sequelize);
    await history.record(
      [artifact({ kind: "changed", body: { other: true } })],
      [event({ type: "changed", repo: "other/repo" })],
    );
    const { artifacts, events } = await selectAll();
    assert.lengthOf(artifacts, 1);
    assert.strictEqual(artifacts[0].kind, "pr_report");
    assert.deepEqual(artifacts[0].body, artifact().body);
    const row = events.find((e) => e.id === event().id);
    assert.strictEqual(row?.type, "pr waiting on owner");
    assert.strictEqual(row?.repo, "playola-radio/playola");
    assert.lengthOf(
      events.filter((e) => e.id === event().id),
      1,
    );
  });

  it("stores strings PostgreSQL cannot hold, with U+FFFD in place of NUL and lone surrogates", async () => {
    const history = new PostgresFactoryHistory(sequelize);
    const artifactId = "2969de36-50de-4b61-9340-408a40d162ae";
    const eventId = "2d841412-1ae9-4af5-9c3d-a2e58a6099f0";
    await history.record(
      [
        artifact({
          id: artifactId,
          body: { text: "a\u0000b\ud800c", ["k\u0000"]: ["\udc00"] },
        }),
      ],
      [
        event({
          id: eventId,
          type: "x\u0000",
          details: { note: "\u0000" },
          artifactId,
        }),
      ],
    );
    const { artifacts, events } = await selectAll();
    assert.deepEqual(artifacts.find((a) => a.id === artifactId)?.body, {
      text: "a\ufffdb\ufffdc",
      ["k\ufffd"]: ["\ufffd"],
    });
    const row = events.find((e) => e.id === eventId);
    assert.strictEqual(row?.type, "x\ufffd");
    assert.deepEqual(row?.details, { note: "\ufffd" });
  });

  it("runs no statement for record([], [])", async () => {
    const history = new PostgresFactoryHistory(sequelize);
    statements.length = 0;
    await history.record([], []);
    assert.deepEqual(statements, []);
  });
});

(dbUrl ? describe : describe.skip)("PostgresFactoryHistory reads", () => {
  const schema = `factory_history_test_${randomBytes(6).toString("hex")}`;
  let admin: Sequelize;
  let sequelize: Sequelize;

  before(async () => {
    admin = new Sequelize(dbUrl as string, {
      dialect: "postgres",
      logging: false,
    });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    sequelize = new Sequelize(dbUrl as string, {
      dialect: "postgres",
      logging: false,
      dialectOptions: { options: `-c search_path=${schema}` },
    });
    await migration.up(sequelize.getQueryInterface(), Sequelize);
  });

  after(async () => {
    await sequelize.close();
    await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.close();
  });

  describeReads(async () => {
    await sequelize.query("TRUNCATE factory_events, factory_artifacts");
    return new PostgresFactoryHistory(sequelize);
  });
});
