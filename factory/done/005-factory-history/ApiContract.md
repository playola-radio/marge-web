# 005 — API contract

Two new reads over the history marge already stores (design 002), for the two new pages. Nothing new is sent by the
factory, nothing is written, and no request goes to GitHub.

```
/factory page            ──GET /v1/factory/snapshot──────────▶  unchanged
/factory/history         ──GET /v1/factory/builds────────────▶  kv_store (latest report) + factory_events + factory_artifacts
/factory/builds/<run>    ──GET /v1/factory/builds/:runId─────▶  the same
factory watch (Mac)      ──POST /v1/factory/sync─────────────▶  unchanged
```

Both new pages ask once when they open, and again on "Try again". Both reads use the existing `authenticate` middleware
(`Authorization: Bearer <marge token>`) and answer errors as `{ "error": "<code>" }`. Like `GET /v1/factory/snapshot`,
they are not rate limited.

## How a build is described

Worked out on the server from the build's recorded events, the same way for both reads. Every time is an ISO 8601 UTC
string.

| Field          | Value                                                                                                                                  |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `runId`        | the attempt's id                                                                                                                       |
| `repo`         | `owner/name`, from its first event                                                                                                     |
| `title`        | from its first event's `design`: `014-recorded-shows` → `014 Recorded shows`. A design not shaped `NNN-name` is shown as it is         |
| `outcome`      | `"finished"` if it has a `design finished` event, else `"abandoned"` if it has `design abandoned`, else `null`                         |
| `live`         | when `outcome` is `null` and the latest report has this run with a status whose role isn't `complete`: that status. Otherwise `null`   |
| `startedAt`    | the time of its earliest event; never `null`                                                                                           |
| `lastEventAt`  | the time of its latest event; never `null`                                                                                             |
| `prs`          | one entry for each `pr` number any of its events has, lowest first; `[]` when there are none                                           |

Each entry of `prs`:

| Field         | Value                                                                                                                              |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `position`    | the `pr` number in the events                                                                                                      |
| `outcome`     | `"merged"` if it has `pr merged`, else `"closed"` if `pr closed`, else `"opened"` if `pr opened`, else `"not_opened"`                |
| `pullRequest` | `{ number, url }`, or `null` when no usable link is stored                                                                         |

`pullRequest` comes from the reports stored with the pull request's `pr opened`, `pr merged` and `pr closed` events.
Only reports of kind `pr_report` count, and only their `body.pullRequest.url`. A `pr opened` report is preferred, then
`pr merged`, then `pr closed`, the newest within each; the first usable address wins. Usable means exactly
`https://github.com/<owner>/<name>/pull/<n>`, with owner and name made of letters, digits, `.`, `_` and `-` (and not
`.` or `..`), and `n` a whole number from 1 without leading zeros. `number` is that `n`. Anything else is ignored. An event's
`details` is not read for a link, because the factory sends none (its sync leaves `details` out on purpose).

A build is **in flight** when `live` is not `null`, and **ended** otherwise. With no report stored, every build is ended.

## GET /v1/factory/builds

**Repo:** `marge-web` (`server/`). **Status:** new. **Caller:** the `/factory/history` page.

Response `200`:

```json
{
  "inFlight": [
    {
      "runId": "98093cbb-16c0-43a9-b026-cc9b1d91c47a",
      "repo": "playola-radio/playola",
      "title": "014 Recorded shows",
      "outcome": null,
      "live": { "label": "Needs you", "role": "attention" },
      "startedAt": "2026-11-27T16:15:00.000Z",
      "lastEventAt": "2026-11-28T01:55:12.301Z",
      "prs": [
        {
          "position": 1,
          "outcome": "opened",
          "pullRequest": {
            "number": 1172,
            "url": "https://github.com/playola-radio/playola/pull/1172"
          }
        }
      ]
    }
  ],
  "ended": [
    {
      "runId": "5b1f7c52-94c5-4a0e-8d0e-6f2f0a9d7e11",
      "repo": "playola-radio/marge-web",
      "title": "003 Pr reviewer read",
      "outcome": "abandoned",
      "live": null,
      "startedAt": "2026-11-23T18:32:00.000Z",
      "lastEventAt": "2026-11-24T17:20:05.120Z",
      "prs": [
        { "position": 1, "outcome": "merged", "pullRequest": null },
        {
          "position": 2,
          "outcome": "merged",
          "pullRequest": {
            "number": 25,
            "url": "https://github.com/playola-radio/marge-web/pull/25"
          }
        },
        { "position": 3, "outcome": "not_opened", "pullRequest": null }
      ]
    }
  ],
  "truncated": false,
  "snapshotReceivedAt": "2026-11-30T14:29:40.000Z",
  "serverNow": "2026-11-30T14:30:00.000Z"
}
```

- `inFlight`: every build in flight that has at least one event. Order: the position of its status in the report's
  status list, then the report's `lastEventAt` for it (oldest first), then the report's `repo`, then `designNumber`. The
  same order as `/factory`.
- `ended`: the newest 100 ended builds by `startedAt`, newest first, then `runId` descending. Ended builds whose every
  event is `build refused for space` are left out before the 100 are counted.
- `truncated`: `true` when more than 100 ended builds would have been listed.
- `snapshotReceivedAt`: when the latest report reached marge; `null` when there has never been one.

| Status | Body                          | When                          | Page shows                                           |
| ------ | ----------------------------- | ----------------------------- | ---------------------------------------------------- |
| `200`  | as above                      | always, even with no builds   | the list, or "No builds recorded"                    |
| `401`  | `{"error":"unauthorized"}`    | no valid marge token          | clears the session, sign-in, then back to the page   |
| `500`  | `{"error":"internal_error"}`  | the server failed             | "Couldn't load the history"                          |

No answer within 15 seconds also shows "Couldn't load the history".

## GET /v1/factory/builds/:runId

**Repo:** `marge-web` (`server/`). **Status:** new. **Caller:** the `/factory/builds/<run>` page.

Response `200`:

```json
{
  "build": {
    "runId": "5b1f7c52-94c5-4a0e-8d0e-6f2f0a9d7e11",
    "repo": "playola-radio/marge-web",
    "title": "003 Pr reviewer read",
    "outcome": "abandoned",
    "live": null,
    "startedAt": "2026-11-23T18:32:00.000Z",
    "lastEventAt": "2026-11-24T17:20:05.120Z",
    "prs": [
      {
        "position": 1,
        "outcome": "merged",
        "pullRequest": null,
        "searchUrl": "https://github.com/playola-radio/marge-web/pulls?q=is%3Apr+head%3Afactory%2F003-pr-reviewer-read%2Fpr-1"
      },
      {
        "position": 2,
        "outcome": "merged",
        "pullRequest": {
          "number": 25,
          "url": "https://github.com/playola-radio/marge-web/pull/25"
        },
        "searchUrl": null
      },
      {
        "position": 3,
        "outcome": "not_opened",
        "pullRequest": null,
        "searchUrl": null
      }
    ]
  },
  "events": [
    {
      "id": "0d841412-1ae9-4af5-9c3d-a2e58a6099f0",
      "at": "2026-11-24T17:20:05.120Z",
      "pr": null,
      "type": "design abandoned"
    },
    {
      "id": "1d841412-1ae9-4af5-9c3d-a2e58a6099f0",
      "at": "2026-11-23T23:23:41.006Z",
      "pr": 3,
      "type": "pr needs attention"
    }
  ],
  "snapshotReceivedAt": "2026-11-30T14:29:40.000Z",
  "serverNow": "2026-11-30T14:30:00.000Z"
}
```

(The example's events are cut short.)

- `build.live`, when not `null`, also has the report's `reason` (up to 300 characters, may be empty):
  `{ "label": "Stopped", "role": "failure", "reason": "factory build exited 1; paused, will retry automatically." }`.
- `searchUrl` is set only when `pullRequest` is `null`, `outcome` isn't `not_opened`, `repo` is exactly `owner/name`,
  and the owner, the name and the first event's `design` are each made only of letters, digits, `.`, `_` and `-` and
  aren't `.` or `..`. Otherwise `null`.
- `events`: every event of the run, newest first. Events with the same time are put in build order first and then
  reversed with the rest: `design claimed`; then events with a `pr`, by `pr` and then by `pr started`,
  `pr implemented`, `gate started`, `gate pass cached`, any other `gate …`, `pr opened`, `review started`,
  `review round`, `pr waiting on owner`, any type not named here, `pr needs attention`, `pr closed`, `pr merged`; then
  any other event without a `pr` (such as `build refused for space`); then `design finished` and `design abandoned`;
  then by `id`.
- Not limited by History's 100, and served for builds History leaves out.

| Status | Body                          | When                                               | Page shows                                         |
| ------ | ----------------------------- | -------------------------------------------------- | -------------------------------------------------- |
| `200`  | as above                      | the run has at least one event                     | the build                                          |
| `400`  | `{"error":"invalid_run_id"}`  | `:runId` isn't a lower-case UUID                   | "No such build"                                    |
| `401`  | `{"error":"unauthorized"}`    | no valid marge token                               | clears the session, sign-in, then back to the page |
| `404`  | `{"error":"not_found"}`       | the run has no events, even if the report lists it | "No such build"                                    |
| `500`  | `{"error":"internal_error"}`  | the server failed                                  | "Couldn't load this build"                         |

No answer within 15 seconds also shows "Couldn't load this build".

## GET /v1/factory/snapshot

**Repo:** `marge-web` (`server/`). **Status:** unchanged. **Caller:** the `/factory` page. Its builds' `runId`, sent
since design 002, is now what a row links to. Full contract: `factory/done/002-factory-overview/ApiContract.md`.

```json
{
  "catalog": { "statuses": [{ "key": "needs_you", "label": "Needs you", "shortLabel": "You", "role": "attention" }] },
  "snapshot": {
    "builds": [
      {
        "runId": "98093cbb-16c0-43a9-b026-cc9b1d91c47a",
        "repo": "playola-radio/playola",
        "designNumber": "014",
        "designName": "Recorded shows",
        "status": "needs_you",
        "stages": ["Implement", "Review gate", "PR open", "Reviewers", "Merge"],
        "currentStage": 4,
        "reason": "Reviews answered. Ready for you to merge.",
        "pr": { "position": 2, "total": 3, "number": 812, "url": "https://github.com/playola-radio/playola/pull/812" },
        "lastEventAt": "2026-11-21T18:34:04.801Z"
      }
    ],
    "counts": { "upNext": 3, "planNotFinished": 1, "done": 22 }
  },
  "receivedAt": "2026-11-21T18:42:31.410Z",
  "serverNow": "2026-11-21T18:43:02.000Z"
}
```

Before any report: `catalog`, `snapshot` and `receivedAt` are `null`.

## POST /v1/factory/sync

**Repo:** `marge-web` (`server/`). **Status:** unchanged. **Caller:** the factory machine, and `make demo-env`'s sample
data. It stores what the two new reads return: the latest report, the events and the reports. It answers `204` with no
body. Request and errors: `factory/done/002-factory-overview/ApiContract.md`.

## Client types (new, in `client/src/Services/FactoryService.ts`)

```ts
export type PullRequestOutcome = "merged" | "closed" | "opened" | "not_opened";

export type BuildPullRequest = {
  position: number;
  outcome: PullRequestOutcome;
  pullRequest: { number: number; url: string } | null;
};

export type BuildSummary = {
  runId: string;
  repo: string;
  title: string;
  outcome: "finished" | "abandoned" | null;
  live: { label: string; role: string } | null;
  startedAt: string;
  lastEventAt: string;
  prs: BuildPullRequest[];
};

export type BuildsResponse = {
  inFlight: BuildSummary[];
  ended: BuildSummary[];
  truncated: boolean;
  snapshotReceivedAt: string | null;
  serverNow: string;
};

export type BuildEvent = { id: string; at: string; pr: number | null; type: string };

export type BuildDetail = Omit<BuildSummary, "live" | "prs"> & {
  live: { label: string; role: string; reason: string } | null;
  prs: (BuildPullRequest & { searchUrl: string | null })[];
};

export type BuildResponse = {
  build: BuildDetail;
  events: BuildEvent[];
  snapshotReceivedAt: string | null;
  serverNow: string;
};
```
