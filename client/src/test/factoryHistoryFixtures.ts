import type {
  BuildDetail,
  BuildResponse,
  BuildSummary,
  BuildsResponse,
} from "../Services/FactoryService";

export const SERVER_NOW = "2026-11-30T14:30:00.000Z";
export const MIN = 60 * 1000;
export const receivedAgo = (ms: number) =>
  new Date(Date.parse(SERVER_NOW) - ms).toISOString();

export const RECORDED_SHOWS = "98093cbb-16c0-43a9-b026-cc9b1d91c47a";
export const STATION_REQS = "1c2d3e4f-0000-4000-8000-000000000011";
export const ASK_THREADS = "1c2d3e4f-0000-4000-8000-000000000012";
export const READ_ABANDONED = "5b1f7c52-94c5-4a0e-8d0e-6f2f0a9d7e11";
export const SPACE_CHECK = "1c2d3e4f-0000-4000-8000-000000000013";

const gh = (repo: string, n: number) => ({
  number: n,
  url: `https://github.com/${repo}/pull/${n}`,
});

export const recordedShows = (): BuildSummary => ({
  runId: RECORDED_SHOWS,
  repo: "playola-radio/playola",
  title: "014 Recorded shows",
  outcome: null,
  live: { label: "Needs you", role: "attention" },
  startedAt: "2026-11-27T10:15:00.000Z",
  lastEventAt: "2026-11-27T19:55:12.301Z",
  prs: [
    {
      position: 1,
      outcome: "opened",
      pullRequest: gh("playola-radio/playola", 1172),
    },
  ],
});

export const stationRequirements = (): BuildSummary => ({
  runId: STATION_REQS,
  repo: "playola-radio/playola",
  title: "001 Remove station requirements",
  outcome: null,
  live: { label: "Stopped", role: "failure" },
  startedAt: "2026-11-29T14:24:00.000Z",
  lastEventAt: "2026-11-29T17:26:00.000Z",
  prs: [
    {
      position: 1,
      outcome: "opened",
      pullRequest: gh("playola-radio/playola", 1178),
    },
  ],
});

export const askThreads = (): BuildSummary => ({
  runId: ASK_THREADS,
  repo: "playola-radio/marge-web",
  title: "004 Pr reviewer ask threads",
  outcome: "finished",
  live: null,
  startedAt: "2026-11-28T19:54:00.000Z",
  lastEventAt: "2026-11-29T11:50:00.000Z",
  prs: [
    {
      position: 1,
      outcome: "merged",
      pullRequest: gh("playola-radio/marge-web", 33),
    },
    {
      position: 2,
      outcome: "merged",
      pullRequest: gh("playola-radio/marge-web", 35),
    },
  ],
});

export const readAbandoned = (): BuildSummary => ({
  runId: READ_ABANDONED,
  repo: "playola-radio/marge-web",
  title: "003 Pr reviewer read",
  outcome: "abandoned",
  live: null,
  startedAt: "2026-11-23T12:32:00.000Z",
  lastEventAt: "2026-11-24T11:20:05.120Z",
  prs: [
    { position: 1, outcome: "merged", pullRequest: null },
    {
      position: 2,
      outcome: "closed",
      pullRequest: gh("playola-radio/marge-web", 25),
    },
    { position: 3, outcome: "not_opened", pullRequest: null },
  ],
});

export const spaceCheck = (): BuildSummary => ({
  runId: SPACE_CHECK,
  repo: "playola-radio/factory",
  title: "003 Space check",
  outcome: null,
  live: null,
  startedAt: "2026-11-10T14:15:00.000Z",
  lastEventAt: "2026-11-10T18:45:00.000Z",
  prs: [],
});

export function buildsResponse(
  overrides: Partial<BuildsResponse> = {},
): BuildsResponse {
  return {
    inFlight: [recordedShows(), stationRequirements()],
    ended: [askThreads(), readAbandoned(), spaceCheck()],
    truncated: false,
    snapshotReceivedAt: receivedAgo(20 * 1000),
    serverNow: SERVER_NOW,
    ...overrides,
  };
}

export const abandonedDetail = (): BuildDetail => ({
  ...readAbandoned(),
  live: null,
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
      outcome: "closed",
      pullRequest: gh("playola-radio/marge-web", 25),
      searchUrl: null,
    },
    { position: 3, outcome: "opened", pullRequest: null, searchUrl: null },
    { position: 4, outcome: "not_opened", pullRequest: null, searchUrl: null },
  ],
});

export const needsYouDetail = (): BuildDetail => ({
  runId: STATION_REQS,
  repo: "playola-radio/playola",
  title: "001 Remove station requirements",
  outcome: null,
  live: {
    label: "Needs you",
    role: "attention",
    reason: "Reviews answered. Ready for you to merge.",
  },
  startedAt: "2026-11-29T14:24:00.000Z",
  lastEventAt: "2026-11-30T04:32:00.000Z",
  prs: [
    {
      position: 1,
      outcome: "merged",
      pullRequest: gh("playola-radio/playola", 1178),
      searchUrl: null,
    },
  ],
});

export function buildResponse(
  build: BuildDetail = abandonedDetail(),
  overrides: Partial<BuildResponse> = {},
): BuildResponse {
  return {
    build,
    events: [
      {
        id: "e5",
        at: "2026-11-24T11:20:05.120Z",
        pr: null,
        type: "design abandoned",
      },
      { id: "e4", at: "2026-11-23T17:23:00.000Z", pr: 2, type: "pr closed" },
      {
        id: "e3",
        at: "2026-11-23T17:22:00.000Z",
        pr: 2,
        type: "pr needs attention",
      },
      {
        id: "e2",
        at: "2026-11-23T17:20:00.000Z",
        pr: 2,
        type: "pr needs attention",
      },
      {
        id: "e1",
        at: "2026-11-23T12:32:00.000Z",
        pr: null,
        type: "design claimed",
      },
    ],
    snapshotReceivedAt: receivedAgo(20 * 1000),
    serverNow: SERVER_NOW,
    ...overrides,
  };
}
