import { createHash, timingSafeEqual } from "node:crypto";
import { type ErrorRequestHandler, type RequestHandler } from "express";
import type { AppDeps } from "../../app.js";
import {
  FACTORY_SNAPSHOT_KEY,
  FACTORY_SNAPSHOT_TTL_SECONDS,
  isUuid,
  parseSync,
} from "../../lib/factorySync/index.js";
import type { RunEvent } from "../../lib/factoryHistory/index.js";
import {
  describeRun,
  inFlightStatuses,
  sortRunEvents,
  type BuildDetail,
  type BuildResponse,
  type BuildsResponse,
  type BuildSummary,
  type StoredSnapshot,
} from "../../lib/factoryRuns/index.js";

const sha256 = (value: string) =>
  createHash("sha256").update(value, "utf8").digest();

/**
 * The factory machine's push: POST /v1/factory/sync, authorised by
 * FACTORY_REPORT_TOKEN. Mounted ahead of the app's JSON parser, so the token
 * is checked before the body is read and a caller without it always gets 401.
 */
export function requireFactoryToken(deps: AppDeps): RequestHandler {
  return (req, res, next) => {
    const expected = deps.config.factoryReportToken;
    const header = req.headers.authorization;
    const match = header ? /^Bearer (\S+)$/.exec(header) : null;
    if (
      !expected ||
      !match ||
      !timingSafeEqual(sha256(match[1]), sha256(expected))
    ) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    next();
  };
}

export function sync(deps: AppDeps): RequestHandler {
  return async (req, res, next) => {
    const parsed = parseSync(req.body);
    if (!parsed) {
      res.status(400).json({ error: "invalid_sync" });
      return;
    }
    try {
      // History first, then the latest state; a failure partway answers 500
      // and the factory's resend finishes the job (already-stored ids are skipped).
      await deps.factoryHistory.record(parsed.artifacts, parsed.events);
      await deps.kv.put(
        FACTORY_SNAPSHOT_KEY,
        JSON.stringify({
          catalog: parsed.catalog,
          snapshot: parsed.snapshot,
          receivedAt: new Date().toISOString(),
        }),
        FACTORY_SNAPSHOT_TTL_SECONDS,
      );
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  };
}

export const bodyErrors: ErrorRequestHandler = (err, _req, res, next) => {
  const type = (err as { type?: unknown } | null)?.type;
  if (type === "entity.parse.failed") {
    res.status(400).json({ error: "invalid_sync" });
    return;
  }
  if (type === "entity.too.large") {
    res.status(413).json({ error: "invalid_sync" });
    return;
  }
  next(err);
};

async function readStored(deps: AppDeps): Promise<StoredSnapshot | null> {
  const row = await deps.kv.get(FACTORY_SNAPSHOT_KEY);
  return row ? (JSON.parse(row) as StoredSnapshot) : null;
}

/** The /factory page's read: GET /v1/factory/snapshot for a signed-in marge user. */
export function snapshot(deps: AppDeps): RequestHandler {
  return async (_req, res, next) => {
    try {
      const stored = await readStored(deps);
      const serverNow = new Date().toISOString();
      if (!stored) {
        res.json({
          catalog: null,
          snapshot: null,
          receivedAt: null,
          serverNow,
        });
        return;
      }
      res.json({ ...stored, serverNow });
    } catch (err) {
      next(err);
    }
  };
}

const MAX_ENDED_BUILDS = 100;

function summarize({ live, prs, ...rest }: BuildDetail): BuildSummary {
  return {
    ...rest,
    live: live && { label: live.label, role: live.role },
    prs: prs.map(({ position, outcome, pullRequest }) => ({
      position,
      outcome,
      pullRequest,
    })),
  };
}

/** The history page's read: every build in flight and the newest ended ones. */
export function listBuilds(deps: AppDeps): RequestHandler {
  return async (_req, res, next) => {
    try {
      // A push records its events before its report, so the report is read first:
      // a build it no longer has then always has its last events here.
      const stored = await readStored(deps);
      const statuses = inFlightStatuses(stored);
      const events = await deps.factoryHistory.listRunEvents({
        inFlightIds: [...statuses.keys()],
        endedLimit: MAX_ENDED_BUILDS + 1,
      });

      const runs = new Map<string, RunEvent[]>();
      for (const event of events) {
        const run = runs.get(event.runId);
        if (run) run.push(event);
        else runs.set(event.runId, [event]);
      }
      const builds = new Map<string, BuildSummary>();
      for (const [runId, runEvents] of runs) {
        const live = statuses.get(runId) ?? null;
        builds.set(runId, summarize(describeRun(runEvents, live)));
      }

      const inFlight = [...statuses.keys()].flatMap((runId) => {
        const build = builds.get(runId);
        return build?.live ? [build] : [];
      });
      const ended = [...builds.values()]
        .filter((build) => !build.live)
        .sort(
          (a, b) =>
            Date.parse(b.startedAt) - Date.parse(a.startedAt) ||
            (a.runId < b.runId ? 1 : -1),
        );

      const body: BuildsResponse = {
        inFlight,
        ended: ended.slice(0, MAX_ENDED_BUILDS),
        truncated: ended.length > MAX_ENDED_BUILDS,
        snapshotReceivedAt: stored?.receivedAt ?? null,
        serverNow: new Date().toISOString(),
      };
      res.json(body);
    } catch (err) {
      next(err);
    }
  };
}

/** The build page's read: one build and its whole timeline, newest first. */
export function getBuild(deps: AppDeps): RequestHandler {
  return async (req, res, next) => {
    const { runId } = req.params;
    if (!isUuid(runId)) {
      res.status(400).json({ error: "invalid_run_id" });
      return;
    }
    try {
      // The report before the events, as in listBuilds.
      const stored = await readStored(deps);
      const events = await deps.factoryHistory.getRunEvents(runId);
      if (!events.length) {
        res.status(404).json({ error: "not_found" });
        return;
      }
      const live = inFlightStatuses(stored).get(runId) ?? null;
      const body: BuildResponse = {
        build: describeRun(events, live),
        events: sortRunEvents(events)
          .reverse()
          .map(({ id, at, pr, type }) => ({ id, at, pr, type })),
        snapshotReceivedAt: stored?.receivedAt ?? null,
        serverNow: new Date().toISOString(),
      };
      res.json(body);
    } catch (err) {
      next(err);
    }
  };
}
