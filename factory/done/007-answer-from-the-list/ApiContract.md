# 007 — API contract

One changed read and three unchanged calls this design relies on: the answer write, the build page's read (its form
moves into a shared component) and the factory's sync (the demo script plays it). No request goes to GitHub.

```
/factory page            ──GET  /v1/factory/snapshot──────────────▶  changed: adds `answers`
/factory page (Send)     ──POST /v1/factory/builds/:runId/answers──▶  unchanged
/factory/builds/<run>    ──GET  /v1/factory/builds/:runId──────────▶  unchanged
factory watch (Mac)      ──POST /v1/factory/sync──────────────────▶  unchanged
```

Both endpoints the list calls use the existing `authenticate` middleware (`Authorization: Bearer <marge token>`) and
answer errors as `{ "error": "<code>" }`. Owner: `marge-web` `server/src/api/factory/factory.api.ts`.

## GET /v1/factory/snapshot — changed

The `/factory` list's read, polled every 30 seconds and asked again at once after a send.

**Change:** the reply gains `answers`, an object keyed by `runId`. It has one entry for each build in
`snapshot.builds` that has `ownerBlocker`, a status whose role isn't `complete`, and at least one stored answer whose
`runId` matches. The entry is that build's newest answer (latest `sentAt`), shaped exactly like an entry of the build
page's `answers` (`viewOf` in `server/src/lib/ownerAnswers/ownerAnswers.lib.ts`). Builds without such an answer have no
key. When nothing is stored, `answers` is `{}`.

The client shows an entry only when its `status` is `sending` or `no_answer` (Design.md decision 4).
The server does not filter by status, so the rule lives in one place.

**Response — 200, factory has reported:**

```json
{
  "catalog": { "statuses": [ { "key": "needs_you", "label": "Needs you", "shortLabel": "You", "role": "attention" } ] },
  "snapshot": {
    "builds": [
      {
        "runId": "6f1d6b52-2c1e-4a5b-9a43-1c2e3d4f5a60",
        "repo": "playola-radio/playola",
        "designNumber": "015",
        "designName": "Station analytics",
        "status": "needs_you",
        "stages": ["Implement", "Review gate", "PR open", "Reviewers", "Merge"],
        "currentStage": 0,
        "reason": "Needs you — once it is handled, answer on marge saying what was done (or commit the design's Answers.md in the factory's worktree for factory/015-station-analytics/pr-1): needs owner: which analytics provider should the station dashboard use — PostHog or Mixpanel?",
        "pr": { "position": 1, "total": 2, "number": null, "url": null },
        "lastEventAt": "2026-12-26T17:02:11.000Z",
        "ownerBlocker": { "design": "015-station-analytics", "pr": 1 }
      }
    ],
    "counts": { "upNext": 3, "planNotFinished": 1, "done": 22 }
  },
  "receivedAt": "2026-12-26T17:05:00.000Z",
  "serverNow": "2026-12-26T17:05:12.000Z",
  "answers": {
    "6f1d6b52-2c1e-4a5b-9a43-1c2e3d4f5a60": {
      "id": "b3a9c0d2-7e41-4f6a-8d2b-0c9e8f7a6b51",
      "text": "Use PostHog. The project key is already set in Render as POSTHOG_KEY, so read it from the environment.",
      "author": { "name": "Brian Keane", "email": "brian@playola.fm" },
      "sentAt": "2026-12-26T17:04:58.000Z",
      "status": "sending",
      "branch": null,
      "commitSha": null,
      "committedAt": null,
      "branchUrl": null,
      "commitUrl": null
    }
  }
}
```

**Response — 200, factory has never reported (unchanged apart from `answers`):**

```json
{ "catalog": null, "snapshot": null, "receivedAt": null, "serverNow": "2026-12-26T17:05:12.000Z", "answers": {} }
```

**Errors:** unchanged — `401 { "error": "unauthorized" }` without a valid marge token; `500 { "error": "internal_error" }`.

**Client model change** (`client/src/Services/FactoryService.ts`):

- `FactoryBuild` gains `ownerBlocker?: { design: string; pr: number }` (already sent by the factory and kept by the
  server; the client type just doesn't name it yet).
- `SnapshotResponse` gains `answers: Record<string, BuildAnswer>` on both branches. `BuildAnswer` is the existing type.

## POST /v1/factory/builds/:runId/answers — unchanged

Sends the owner's answer for a waiting build. Called today by the build page; now also by the list row.

**Request:**

```json
{ "text": "Use PostHog. The project key is already set in Render as POSTHOG_KEY, so read it from the environment." }
```

**Response — 201:**

```json
{
  "answer": {
    "id": "b3a9c0d2-7e41-4f6a-8d2b-0c9e8f7a6b51",
    "text": "Use PostHog. The project key is already set in Render as POSTHOG_KEY, so read it from the environment.",
    "author": { "name": "Brian Keane", "email": "brian@playola.fm" },
    "sentAt": "2026-12-26T17:04:58.000Z",
    "status": "sending",
    "branch": null,
    "commitSha": null,
    "committedAt": null,
    "branchUrl": null,
    "commitUrl": null
  }
}
```

**Errors:**

| Status | Body | When | Row shows |
| --- | --- | --- | --- |
| 400 | `{ "error": "invalid_run_id" }` | `runId` is not a UUID | "Couldn't send. Try again." |
| 400 | `{ "error": "invalid_answer" }` | text missing, only spaces, or over 16,000 characters | "Write an answer first, up to 16,000 characters." |
| 401 | `{ "error": "unauthorized" }` | no valid marge token | sends the user to sign in, then back to `/factory` |
| 409 | `{ "error": "not_waiting" }` | the build has no `ownerBlocker` or is complete | "The factory says this build isn't waiting for an answer any more." and reloads |
| 409 | `{ "error": "already_pending" }` | an answer for this build is still `sending` | "An answer is already on its way to the factory. Wait for it to be picked up." and reloads |
| 500 | `{ "error": "internal_error" }` | anything else | "Couldn't send. Try again." |

## GET /v1/factory/builds/:runId — unchanged

The build page's read. Called today by `/factory/builds/<runId>`; this design only moves its answer form into a shared
component. Owner: `marge-web` `getBuild()` in `server/src/api/factory/factory.api.ts`. Auth: `authenticate` (marge
token).

**Response — 200** (shortened to the fields the answer area reads; `build`, `events` and the rest are as design 005):

```json
{
  "build": {
    "runId": "6f1d6b52-2c1e-4a5b-9a43-1c2e3d4f5a60",
    "repo": "playola-radio/playola",
    "title": "015 Station analytics",
    "outcome": null,
    "live": {
      "label": "Needs you",
      "role": "attention",
      "reason": "Needs you — once it is handled, answer on marge saying what was done (or commit the design's Answers.md in the factory's worktree for factory/015-station-analytics/pr-1): needs owner: which analytics provider should the station dashboard use — PostHog or Mixpanel?",
      "ownerBlocker": { "design": "015-station-analytics", "pr": 1 }
    },
    "startedAt": "2026-12-26T16:40:00.000Z",
    "lastEventAt": "2026-12-26T17:02:11.000Z",
    "prs": [{ "position": 1, "outcome": "not_opened", "pullRequest": null, "searchUrl": null }]
  },
  "answers": [
    {
      "id": "b3a9c0d2-7e41-4f6a-8d2b-0c9e8f7a6b51",
      "text": "Use PostHog. The project key is already set in Render as POSTHOG_KEY, so read it from the environment.",
      "author": { "name": "Brian Keane", "email": "brian@playola.fm" },
      "sentAt": "2026-12-26T17:04:58.000Z",
      "status": "committed",
      "branch": "factory/015-station-analytics/pr-1",
      "commitSha": "3f9c2a1d0e4b5a6978c1d2e3f4a5b6c7d8e9f0a1",
      "committedAt": "2026-12-26T17:05:40.000Z",
      "branchUrl": "https://github.com/playola-radio/playola/tree/factory/015-station-analytics/pr-1",
      "commitUrl": "https://github.com/playola-radio/playola/commit/3f9c2a1d0e4b5a6978c1d2e3f4a5b6c7d8e9f0a1"
    }
  ],
  "events": [{ "id": "0d841412-1ae9-4af5-9c3d-a2e58a6099f0", "at": "2026-12-26T17:02:11.000Z", "pr": 1, "type": "pr needs attention" }],
  "snapshotReceivedAt": "2026-12-26T17:05:00.000Z",
  "serverNow": "2026-12-26T17:05:12.000Z"
}
```

**Errors:** `400 { "error": "invalid_run_id" }`, `401 { "error": "unauthorized" }`, `404 { "error": "not_found" }`,
`500 { "error": "internal_error" }`.

## POST /v1/factory/sync — unchanged

The factory's push (contract: the factory repo's `docs/reporting.md`, as extended by factory PR #43). Owner:
`marge-web` `sync()` in `server/src/api/factory/factory.api.ts`. Auth: `Authorization: Bearer <FACTORY_REPORT_TOKEN>`.
This design calls it only from `scripts/demo-factory-answer.mjs`, which plays the factory in the demo environment.

**Request** (the parts the answer flow uses; `catalog`, `snapshot`, `events` and `artifacts` are always present):

```json
{
  "catalog": { "statuses": [ { "key": "running", "label": "Running", "shortLabel": "Running", "role": "active" } ] },
  "snapshot": {
    "builds": [
      {
        "runId": "6f1d6b52-2c1e-4a5b-9a43-1c2e3d4f5a60",
        "repo": "playola-radio/playola",
        "designNumber": "015",
        "designName": "Station analytics",
        "status": "running",
        "stages": ["Implement", "Review gate", "PR open", "Reviewers", "Merge"],
        "currentStage": 0,
        "reason": "Implementing.",
        "pr": { "position": 1, "total": 2, "number": null, "url": null },
        "lastEventAt": "2026-12-26T17:05:40.000Z"
      }
    ],
    "counts": { "upNext": 3, "planNotFinished": 1, "done": 22 }
  },
  "events": [],
  "artifacts": [],
  "answerResults": [
    {
      "id": "b3a9c0d2-7e41-4f6a-8d2b-0c9e8f7a6b51",
      "outcome": "committed",
      "branch": "factory/015-station-analytics/pr-1",
      "commitSha": "3f9c2a1d0e4b5a6978c1d2e3f4a5b6c7d8e9f0a1",
      "committedAt": "2026-12-26T17:05:40.000Z"
    }
  ]
}
```

A refused answer is reported as `{ "id": "…", "outcome": "not_waiting", "branch": null, "commitSha": null,
"committedAt": null }`.

**Response — 200** when an owner answer (or an add request) waits for the factory; otherwise `204` with no body:

```json
{
  "onboardRequests": [],
  "ownerAnswers": [
    {
      "id": "b3a9c0d2-7e41-4f6a-8d2b-0c9e8f7a6b51",
      "runId": "6f1d6b52-2c1e-4a5b-9a43-1c2e3d4f5a60",
      "design": "015-station-analytics",
      "pr": 1,
      "text": "Use PostHog. The project key is already set in Render as POSTHOG_KEY, so read it from the environment.",
      "author": { "name": "Brian Keane", "email": "brian@playola.fm" },
      "sentAt": "2026-12-26T17:04:58.000Z"
    }
  ]
}
```

**Errors:** `400 { "error": "invalid_sync" }`, `401 { "error": "unauthorized" }`, `413 { "error": "invalid_sync" }`,
`500 { "error": "internal_error" }`.
