import type { AnswerView } from "../ownerAnswers/index.js";
import type { RunEvent } from "../factoryHistory/index.js";
import type {
  FactoryCatalog,
  FactorySnapshot,
  OwnerBlocker,
} from "../factorySync/index.js";

// How a build is described from its recorded events: ApiContract.md of design
// 005, "How a build is described". Both reads use these rules.

export type PullRequestOutcome = "merged" | "closed" | "opened" | "not_opened";

export interface PullRequestLink {
  number: number;
  url: string;
}

export interface RunPullRequest {
  position: number;
  outcome: PullRequestOutcome;
  pullRequest: PullRequestLink | null;
  searchUrl: string | null;
}

export interface LiveStatus {
  label: string;
  role: string;
  reason: string;
  ownerBlocker: OwnerBlocker | null;
}

export interface BuildDetail {
  runId: string;
  repo: string;
  title: string;
  outcome: "finished" | "abandoned" | null;
  live: LiveStatus | null;
  startedAt: string;
  lastEventAt: string;
  prs: RunPullRequest[];
}

export type BuildSummary = Omit<BuildDetail, "live" | "prs"> & {
  live: Omit<LiveStatus, "reason" | "ownerBlocker"> | null;
  prs: Omit<RunPullRequest, "searchUrl">[];
};

export interface BuildsResponse {
  inFlight: BuildSummary[];
  ended: BuildSummary[];
  truncated: boolean;
  snapshotReceivedAt: string | null;
  serverNow: string;
}

export type BuildEvent = Pick<RunEvent, "id" | "at" | "pr" | "type">;

export interface BuildResponse {
  build: BuildDetail;
  answers: AnswerView[];
  events: BuildEvent[];
  snapshotReceivedAt: string | null;
  serverNow: string;
}

/** The latest report, as POST /v1/factory/sync stores it. */
export interface StoredSnapshot {
  catalog: FactoryCatalog;
  snapshot: FactorySnapshot;
  receivedAt: string;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const FIRST_PR_TYPES = [
  "pr started",
  "pr implemented",
  "gate started",
  "gate pass cached",
  "gate …",
  "pr opened",
  "review started",
  "review round",
  "pr waiting on owner",
];
const LAST_PR_TYPES = ["pr needs attention", "pr closed", "pr merged"];

/** Where an event type comes within a pull request; an unknown type sits between the two lists. */
function prTypeRank(type: string): number {
  const last = LAST_PR_TYPES.indexOf(type);
  if (last !== -1) return FIRST_PR_TYPES.length + 1 + last;
  const first = FIRST_PR_TYPES.indexOf(type);
  if (first !== -1) return first;
  return type.startsWith("gate ")
    ? FIRST_PR_TYPES.indexOf("gate …")
    : FIRST_PR_TYPES.length;
}

function buildRank({ type, pr }: RunEvent): number {
  if (type === "design claimed") return 0;
  if (type === "design finished" || type === "design abandoned") return 3;
  return pr === null ? 2 : 1;
}

function compareSameTime(a: RunEvent, b: RunEvent): number {
  return (
    buildRank(a) - buildRank(b) ||
    (a.pr ?? 0) - (b.pr ?? 0) ||
    (a.pr === null ? 0 : prTypeRank(a.type) - prTypeRank(b.type)) ||
    compareText(a.id, b.id)
  );
}

/**
 * Oldest first. The factory writes several events in one millisecond with
 * random ids, so those are put in the order a build goes through.
 */
export function sortRunEvents(events: RunEvent[]): RunEvent[] {
  return [...events].sort(
    (a, b) => Date.parse(a.at) - Date.parse(b.at) || compareSameTime(a, b),
  );
}

/** `014-recorded-shows` → `014 Recorded shows`; any other shape as it is. */
export function parseBuildTitle(design: string): string {
  const match = /^(\d{3})-(.+)$/.exec(design);
  if (!match) return design;
  const name = match[2].replaceAll("-", " ");
  return `${match[1]} ${name.charAt(0).toUpperCase()}${name.slice(1)}`;
}

function isSafeSegment(segment: string): boolean {
  return (
    /^[A-Za-z0-9._-]+$/.test(segment) && segment !== "." && segment !== ".."
  );
}

/** A stored address, if it is exactly `https://github.com/<owner>/<name>/pull/<n>`. */
export function parsePullRequestUrl(
  raw: string | null,
): PullRequestLink | null {
  const match =
    /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/([1-9][0-9]*)$/.exec(
      raw ?? "",
    );
  if (!match) return null;
  const [url, owner, name, digits] = match;
  const number = Number(digits);
  if (
    !isSafeSegment(owner) ||
    !isSafeSegment(name) ||
    !Number.isSafeInteger(number)
  )
    return null;
  return { number, url };
}

/** A GitHub search for a pull request's branch, or `null` when it can't be built safely. */
export function githubPrSearchUrl(
  repo: string,
  design: string,
  position: number,
): string | null {
  const segments = repo.split("/");
  if (segments.length !== 2 || ![...segments, design].every(isSafeSegment))
    return null;
  const url = new URL(`https://github.com/${segments[0]}/${segments[1]}/pulls`);
  url.searchParams.set("q", `is:pr head:factory/${design}/pr-${position}`);
  return url.toString();
}

/**
 * Every build of the latest report whose status isn't complete, by `runId`, in
 * the order of /factory (`sortBuilds` in the client's utils/factoryOverview.ts).
 */
export function inFlightStatuses(
  stored: StoredSnapshot | null,
): Map<string, LiveStatus> {
  if (!stored) return new Map();
  const { statuses } = stored.catalog;
  const inFlight = stored.snapshot.builds.flatMap((build) => {
    const position = statuses.findIndex(({ key }) => key === build.status);
    const status = statuses[position];
    return status.role === "complete" ? [] : [{ build, position, status }];
  });
  inFlight.sort(
    (a, b) =>
      a.position - b.position ||
      Date.parse(a.build.lastEventAt) - Date.parse(b.build.lastEventAt) ||
      compareText(a.build.repo, b.build.repo) ||
      compareText(a.build.designNumber, b.build.designNumber),
  );
  return new Map(
    inFlight.map(({ build, status: { label, role } }) => [
      build.runId,
      {
        label,
        role,
        reason: build.reason,
        ownerBlocker: build.ownerBlocker ?? null,
      },
    ]),
  );
}

function pullRequestOutcome(events: RunEvent[]): PullRequestOutcome {
  const has = (type: string) => events.some((event) => event.type === type);
  if (has("pr merged")) return "merged";
  if (has("pr closed")) return "closed";
  return has("pr opened") ? "opened" : "not_opened";
}

/** The newest usable address of an opened report, else a merged one, else a closed one. */
function pullRequestLink(sorted: RunEvent[]): PullRequestLink | null {
  const newestFirst = [...sorted].reverse();
  for (const type of ["pr opened", "pr merged", "pr closed"]) {
    for (const event of newestFirst) {
      const link =
        event.type === type ? parsePullRequestUrl(event.pullRequestUrl) : null;
      if (link) return link;
    }
  }
  return null;
}

function buildOutcome(events: RunEvent[]): BuildDetail["outcome"] {
  if (events.some(({ type }) => type === "design finished")) return "finished";
  return events.some(({ type }) => type === "design abandoned")
    ? "abandoned"
    : null;
}

/** Describes one run from all of its events (at least one) and its status in the latest report. */
export function describeRun(
  events: RunEvent[],
  live: LiveStatus | null,
): BuildDetail {
  const sorted = sortRunEvents(events);
  const { runId, repo, design, at: startedAt } = sorted[0];
  const outcome = buildOutcome(sorted);

  const byPosition = new Map<number, RunEvent[]>();
  for (const event of sorted) {
    if (event.pr === null) continue;
    byPosition.set(event.pr, [...(byPosition.get(event.pr) ?? []), event]);
  }
  const prs = [...byPosition]
    .sort(([a], [b]) => a - b)
    .map(([position, prEvents]): RunPullRequest => {
      const prOutcome = pullRequestOutcome(prEvents);
      const pullRequest = pullRequestLink(prEvents);
      const searchable = pullRequest === null && prOutcome !== "not_opened";
      return {
        position,
        outcome: prOutcome,
        pullRequest,
        searchUrl: searchable
          ? githubPrSearchUrl(repo, design, position)
          : null,
      };
    });

  return {
    runId,
    repo,
    title: parseBuildTitle(design),
    outcome,
    live: outcome === null ? live : null,
    startedAt,
    lastEventAt: sorted[sorted.length - 1].at,
    prs,
  };
}
