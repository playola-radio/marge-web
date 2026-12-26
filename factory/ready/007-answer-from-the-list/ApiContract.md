# 007 — API contract

One changed read and one unchanged write. The factory's side (`POST /v1/factory/sync`, `ownerBlocker`, `ownerAnswers`,
`answerResults`) is unchanged from marge-web PR #43 and factory PR #43. No request goes to GitHub.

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

The client shows an entry only when its `status` is `sending`, `no_answer` or `not_waiting` (Design.md decision 4).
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
