import { QueryTypes, type Sequelize } from "sequelize";
import type { Config } from "../config/index.js";
import { getSequelize } from "../../db/index.js";
import type { FactoryArtifact, FactoryEvent } from "../factorySync/index.js";

/** One stored event, with the pull request address its report holds, if any. */
export interface RunEvent {
  id: string;
  runId: string;
  at: string;
  repo: string;
  design: string;
  pr: number | null;
  type: string;
  pullRequestUrl: string | null;
}

/**
 * The factory machine's build history: every event and report it pushes, kept
 * once by id. An id already stored is skipped and the first copy stays, so a
 * resent push is always safe. The reads answer events in any order.
 */
export interface FactoryHistory {
  record(artifacts: FactoryArtifact[], events: FactoryEvent[]): Promise<void>;
  /**
   * Every event of the runs in flight (in `inFlightIds`, with no finished or
   * abandoned event) and of the newest `endedLimit` other runs. A run whose
   * every event is a refusal for space doesn't count as ended.
   */
  listRunEvents(query: {
    inFlightIds: string[];
    endedLimit: number;
  }): Promise<RunEvent[]>;
  getRunEvents(runId: string): Promise<RunEvent[]>;
}

const REFUSED = "build refused for space";
const OUTCOMES = ["design finished", "design abandoned"];
const LINKING_TYPES = ["pr opened", "pr merged", "pr closed"];

export class MemoryFactoryHistory implements FactoryHistory {
  readonly artifacts = new Map<string, FactoryArtifact>();
  readonly events = new Map<string, FactoryEvent>();

  async record(
    artifacts: FactoryArtifact[],
    events: FactoryEvent[],
  ): Promise<void> {
    for (const artifact of artifacts) {
      if (!this.artifacts.has(artifact.id))
        this.artifacts.set(artifact.id, artifact);
    }
    for (const event of events) {
      if (!this.events.has(event.id)) this.events.set(event.id, event);
    }
  }

  async listRunEvents({
    inFlightIds,
    endedLimit,
  }: {
    inFlightIds: string[];
    endedLimit: number;
  }): Promise<RunEvent[]> {
    const runs = new Map<string, RunEvent[]>();
    for (const event of this.events.values()) {
      const run = runs.get(event.runId);
      if (run) run.push(this.toRunEvent(event));
      else runs.set(event.runId, [this.toRunEvent(event)]);
    }
    const inFlight: RunEvent[] = [];
    const ended: Array<{
      runId: string;
      startedAt: number;
      events: RunEvent[];
    }> = [];
    for (const [runId, events] of runs) {
      if (
        inFlightIds.includes(runId) &&
        !events.some((e) => OUTCOMES.includes(e.type))
      ) {
        inFlight.push(...events);
      } else if (events.some((e) => e.type !== REFUSED)) {
        const startedAt = Math.min(...events.map((e) => Date.parse(e.at)));
        ended.push({ runId, startedAt, events });
      }
    }
    ended.sort(
      (a, b) => b.startedAt - a.startedAt || (a.runId < b.runId ? 1 : -1),
    );
    return [
      ...inFlight,
      ...ended.slice(0, endedLimit).flatMap((run) => run.events),
    ];
  }

  async getRunEvents(runId: string): Promise<RunEvent[]> {
    return [...this.events.values()]
      .filter((event) => event.runId === runId)
      .map((event) => this.toRunEvent(event));
  }

  private toRunEvent(event: FactoryEvent): RunEvent {
    const { id, runId, at, repo, design, pr, type } = event;
    return {
      id,
      runId,
      at: new Date(at).toISOString(),
      repo,
      design,
      pr,
      type,
      pullRequestUrl: this.pullRequestUrl(event),
    };
  }

  private pullRequestUrl({ type, artifactId }: FactoryEvent): string | null {
    if (artifactId === null || !LINKING_TYPES.includes(type)) return null;
    const artifact = this.artifacts.get(artifactId);
    if (artifact?.kind !== "pr_report") return null;
    const pullRequest = artifact.body.pullRequest as
      | { url?: unknown }
      | null
      | undefined;
    const url = pullRequest?.url;
    return typeof url === "string" ? url : null;
  }
}

/**
 * PostgreSQL's jsonb refuses NUL and unpaired UTF-16 surrogates, so a push
 * holding one would fail on every resend. Each such character, in keys and
 * values alike, is stored as U+FFFD instead.
 */
const LONE_SURROGATE =
  /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

function storable(value: unknown): unknown {
  if (typeof value === "string") {
    return value
      .replaceAll("\u0000", "\ufffd")
      .replace(LONE_SURROGATE, "\ufffd");
  }
  if (Array.isArray(value)) return value.map(storable);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        storable(k) as string,
        storable(v),
      ]),
    );
  }
  return value;
}

const SELECT_RUN_EVENTS = `
  SELECT e.id, e.run_id AS "runId", e.at, e.repo, e.design, e.pr, e.type,
    CASE WHEN jsonb_typeof(a.body #> '{pullRequest,url}') = 'string'
      THEN a.body #>> '{pullRequest,url}' END AS "pullRequestUrl"
  FROM factory_events e
  LEFT JOIN factory_artifacts a ON a.id = e.artifact_id
    AND a.kind = 'pr_report'
    AND e.type IN ('pr opened', 'pr merged', 'pr closed')`;

type RunEventRow = Omit<RunEvent, "at"> & { at: Date };

const fromRow = (row: RunEventRow): RunEvent => ({
  ...row,
  at: new Date(row.at).toISOString(),
});

export class PostgresFactoryHistory implements FactoryHistory {
  constructor(private sequelize: Sequelize) {}

  async record(
    artifacts: FactoryArtifact[],
    events: FactoryEvent[],
  ): Promise<void> {
    if (artifacts.length) {
      const rows = artifacts.map(({ id, kind, at, body }) => ({
        id,
        kind,
        at,
        body,
      }));
      await this.sequelize.query(
        `INSERT INTO factory_artifacts (id, kind, at, body)
         SELECT id, kind, at, body
         FROM jsonb_to_recordset($rows::jsonb) AS r(id uuid, kind text, at timestamptz, body jsonb)
         ON CONFLICT (id) DO NOTHING`,
        {
          bind: { rows: JSON.stringify(storable(rows)) },
          type: QueryTypes.INSERT,
        },
      );
    }
    if (events.length) {
      const rows = events.map((e) => ({
        id: e.id,
        run_id: e.runId,
        at: e.at,
        repo: e.repo,
        design: e.design,
        pr: e.pr,
        type: e.type,
        details: e.details,
        artifact_id: e.artifactId,
      }));
      await this.sequelize.query(
        `INSERT INTO factory_events (id, run_id, at, repo, design, pr, type, details, artifact_id)
         SELECT id, run_id, at, repo, design, pr, type, details, artifact_id
         FROM jsonb_to_recordset($rows::jsonb) AS r(
           id uuid, run_id uuid, at timestamptz, repo text, design text,
           pr integer, type text, details jsonb, artifact_id uuid
         )
         ON CONFLICT (id) DO NOTHING`,
        {
          bind: { rows: JSON.stringify(storable(rows)) },
          type: QueryTypes.INSERT,
        },
      );
    }
  }

  async listRunEvents({
    inFlightIds,
    endedLimit,
  }: {
    inFlightIds: string[];
    endedLimit: number;
  }): Promise<RunEvent[]> {
    const rows = await this.sequelize.query<RunEventRow>(
      `WITH runs AS (
         SELECT run_id, MIN(at) AS started_at,
           BOOL_OR(type <> 'build refused for space') AS has_other,
           run_id = ANY($inFlightIds::uuid[])
             AND NOT BOOL_OR(type IN ('design finished', 'design abandoned')) AS in_flight
         FROM factory_events
         GROUP BY run_id
       ), selected AS (
         SELECT run_id FROM runs WHERE in_flight
         UNION ALL
         (SELECT run_id FROM runs WHERE NOT in_flight AND has_other
          ORDER BY started_at DESC, run_id DESC LIMIT $endedLimit)
       )
       ${SELECT_RUN_EVENTS}
       JOIN selected USING (run_id)`,
      { bind: { inFlightIds, endedLimit }, type: QueryTypes.SELECT },
    );
    return rows.map(fromRow);
  }

  async getRunEvents(runId: string): Promise<RunEvent[]> {
    const rows = await this.sequelize.query<RunEventRow>(
      `${SELECT_RUN_EVENTS} WHERE e.run_id = $runId`,
      { bind: { runId }, type: QueryTypes.SELECT },
    );
    return rows.map(fromRow);
  }
}

export async function createFactoryHistory(
  config: Config,
): Promise<FactoryHistory> {
  if (config.kvBackend === "memory") return new MemoryFactoryHistory();
  const sequelize = getSequelize();
  if (!sequelize)
    throw new Error("DATABASE_URL is required when KV_BACKEND=postgres");
  return new PostgresFactoryHistory(sequelize);
}
