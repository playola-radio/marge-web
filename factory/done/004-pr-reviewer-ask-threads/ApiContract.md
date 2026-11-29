# 004 — PR Reviewer ask: API contract

All endpoints are owned by marge-web (`server/`) and mount under `/v1/pr-reviewer` behind the existing `authenticate` middleware (Bearer marge JWT, payload `{ email, name }`), exactly like 003. The asker's identity is the lowercased JWT `email`. When the reviewer isn't configured, every route answers `503 { "error": "pr_reviewer_unavailable" }` (003's rule). A JWT without an `email` answers `401 { "error": "unauthorized" }` (003's existing handler behaviour).

**Privacy rule for every thread route:** a thread is visible and changeable only by its asker. Another user's thread, or a thread whose `run_id` doesn't match the path's `:runId`, answers `404 { "error": "thread_not_found" }`, as does, on a route with a `:threadId`, a `:runId` or `:threadId` that isn't a UUID — never `403`, so thread ids leak nothing.

## The `Thread` JSON (shared by every endpoint that returns a thread)

```json
{
  "id": "6b1d2c9e-0a43-4f7e-8a51-3f0d9e2b7c11",
  "runId": "0d4f8a1e-6c2b-4b4e-9a1a-2f6f1f1f9b3c",
  "headSha": "ef9d1d7a8c0b4a5d9e2f3a4b5c6d7e8f9a0b1c2d",
  "anchor": {
    "kind": "lines",
    "chapterKey": "retry-logic",
    "step": 1,
    "path": "server/src/lib/prReviewer/index.ts",
    "side": "new",
    "start": 37,
    "end": 38
  },
  "chapterNumber": 2,
  "status": "answered",
  "activity": null,
  "failure": null,
  "resolved": false,
  "messages": [
    {
      "id": "a3f0c1d2-1111-4b2c-9d3e-000000000001",
      "role": "user",
      "body": "Why is the retry delay 15s here rather than exponential?",
      "lookups": null,
      "model": null,
      "createdAt": "2026-11-27T17:30:00.000Z"
    },
    {
      "id": "a3f0c1d2-1111-4b2c-9d3e-000000000002",
      "role": "assistant",
      "body": "The delay only spaces out **automatic** retries…",
      "lookups": [
        { "kind": "read", "path": "server/src/lib/prReviewer/runner.ts", "ref": "head", "start": 10, "end": 48 },
        { "kind": "search", "pattern": "RETRY_DELAY", "path": "server/src" },
        { "kind": "search", "pattern": "maxAttempts" }
      ],
      "model": "claude-opus-5-5",
      "createdAt": "2026-11-27T17:30:41.000Z"
    }
  ],
  "createdAt": "2026-11-27T17:30:00.000Z",
  "updatedAt": "2026-11-27T17:30:41.000Z"
}
```

- `runId` / `headSha` come from the thread's run (joined, not stored on the thread). The client treats a thread whose `runId` differs from the displayed run's id as an **earlier-revision** thread: listed under "on earlier revisions", tagged `at <first 7 of headSha>`, opened read-only in the side panel.
- `anchor` is one of:
  - `{ "kind": "general" }` — a whole-PR question.
  - `{ "kind": "chapter", "chapterKey": string }` — `chapterKey` is a `chapters[].key` in the run's document (the same key reviewed marks use).
  - `{ "kind": "lines", "chapterKey": string, "step": integer ≥ 0, "path": string, "side": "old" | "new", "start": integer ≥ 1, "end": integer ≥ start }` — `step` is the 0-based index into that chapter's `steps[]`; `path` is a file shown in that step; `side` `"old"` counts base line numbers (left column), `"new"` head line numbers (right column); the selection is one contiguous range on one side of one file block.
- `chapterNumber`: for `lines` and `chapter` anchors, the 1-based position of `anchor.chapterKey` in **the thread's own run's** document (`pr_reviewer_documents.document.chapters`), computed when the response is built — not stored, and not looked up in the displayed run, whose chapters may differ. `null` for `general` anchors. The client uses it for every anchor label ("index.ts:37–38 · chapter 2", "Chapter 3"), current or earlier revision.
- `status`: `queued` (waiting for a worker) → `asking` (the model is working) → `answered` / `failed`. A follow-up or Ask again puts it back to `queued`.
- `activity`: one short line written by the server while `asking` ("Reading index.ts…", "Searching for `retryDelay` in server/src…"), else null.
- `failure`: one plain-English line when `failed` ("The model didn't answer in time."), else null. The underlying error is logged server-side, not returned.
- `resolved`: true when the asker marked it resolved.
- `messages`: in conversation order. `role` is `user` or `assistant`. `lookups` is the list of lookups the model ran successfully for that answer (assistant only, else null; a `read` records the lines actually read). `model` is the model that wrote that answer (assistant only, else null). The client shows an answer's duration as its `createdAt` minus the preceding user message's `createdAt`. When `status` is `failed`, the last message is the unanswered user question.

## GET `/v1/pr-reviewer/:org/:repo/pulls/:prNumber/threads` — new

The caller's threads on **every run** of this PR (current and earlier revisions), newest first, each with all its messages. Reads Postgres only — never calls GitHub — so it is cheap enough to poll: the client fetches it once when chapters load, then every ~1.5 s while any returned thread is `queued` or `asking`, and stops when none is. `org`/`repo` are lowercased as in 003.

Response `200`:

```json
{ "threads": [ { "…": "Thread JSON above" } ] }
```

`{ "threads": [] }` when the PR has no runs or the caller has asked nothing.

Errors: `404 { "error": "pr_not_found" }` for a malformed `prNumber` (003's path parsing); `401`; `503`.

## POST `/v1/pr-reviewer/runs/:runId/threads` — new

Ask a new question on a `ready` run. Creates the thread (`queued`) and its first user message in one transaction and wakes the ask worker.

Request:

```json
{ "anchor": { "kind": "chapter", "chapterKey": "retry-logic" }, "question": "What breaks if this runs twice?" }
```

- `question` is trimmed; it must be 1–4,000 characters after trimming.
- `anchor` is validated against the run's stored document: the `chapterKey` exists; for `lines`, `step` exists in that chapter and `path` is one of that step's files.
- **In-flight cap:** if the caller already has 3 threads `queued` or `asking` (across all PRs), the request is refused. The count and insert are serialized per user so two simultaneous asks can't both slip under the cap.

Response `201`: `{ "thread": { "…": "Thread JSON" } }`.

Errors:
- `400 { "error": "invalid_question" }` — empty, or over 4,000 characters.
- `400 { "error": "invalid_anchor" }` — malformed, or not in the run's document.
- `404 { "error": "run_not_found" }`.
- `409 { "error": "run_not_ready" }` — the run isn't `ready`.
- `429 { "error": "too_many_active_questions" }` — 3 already in flight.
- `401`, `503`.

## POST `/v1/pr-reviewer/runs/:runId/threads/:threadId/messages` — new

Send a follow-up on an `answered` thread, or **Ask again** on a `failed` one.

- On an `answered` thread: appends a user message.
- On a `failed` thread: replaces the unanswered last user message's text (and its `createdAt`) with this one — the thread never holds two unanswered questions in a row.
- Either way: `status` → `queued`, clears `activity` and `failure`, clears `resolved` (asking again reopens the thread), and wakes the ask worker. Same 1–4,000 character rule and in-flight cap as creating a thread.
- The thread must belong to `:runId`; an earlier-revision thread can't be followed up through the displayed run (it answers `404`), which also enforces the read-only rule server-side.

Request: `{ "question": "And if the lease expires mid-write?" }`

Response `201`: `{ "thread": { "…": "Thread JSON" } }`.

Errors: `400 invalid_question`; `404 thread_not_found`; `409 { "error": "thread_asking" }` — the thread is `queued` or `asking`; `429 too_many_active_questions`; `401`, `503`.

## PUT `/v1/pr-reviewer/runs/:runId/threads/:threadId/resolved` — new

Idempotently mark the thread resolved (keeps the first resolve time if already resolved). Same style as 003's reviewed marks. Response `204`. Errors: `404 thread_not_found`; `401`, `503`.

## DELETE `/v1/pr-reviewer/runs/:runId/threads/:threadId/resolved` — new

Idempotently reopen it. Response `204` (also when it wasn't resolved). Errors: `404 thread_not_found`; `401`, `503`.

## Existing endpoints the page uses — unchanged

All endpoints below are owned by `marge-web` (`server/`) and are **unchanged** from `factory/done/003-pr-reviewer-read/ApiContract.md` (and `server/src/api/auth/auth.api.ts`, `server/src/api/user/user.api.ts`).

Shared `run` JSON (returned by the run endpoints below):

```json
{
  "id": "0d4f8a1e-6c2b-4b4e-9a1a-2f6f1f1f9b3c",
  "org": "playola-radio",
  "repo": "playola",
  "prNumber": 123,
  "headSha": "ef9d1d7a8c0b4a5d9e2f3a4b5c6d7e8f9a0b1c2d",
  "baseSha": "2f26b5d1c3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8",
  "pipelineVersion": "1",
  "status": "generating",
  "progress": { "stage": "write", "completedChapters": 3, "totalChapters": 7 },
  "failure": null,
  "failureDetail": null,
  "pr": {
    "title": "Fix flaky tests by cutting slow git setup work",
    "url": "https://github.com/playola-radio/playola/pull/123",
    "baseRef": "main",
    "headRef": "brian-keane/chapters-flaky-test-fix",
    "commits": 3
  },
  "createdAt": "2026-11-22T17:30:00.000Z",
  "updatedAt": "2026-11-22T17:31:12.000Z"
}
```

### GET `/v1/pr-reviewer/:org/:repo/pulls/:prNumber/runs/latest` — `marge-web`, unchanged

Picks the run the page shows (`run`, `newerRun`, `pr.currentHeadSha`/`currentBaseSha`). The thread list is split by comparing each thread's `runId` with the displayed `run.id`.

Request body: none.

Response `200`:

```json
{
  "pr": {
    "title": "Fix flaky tests by cutting slow git setup work",
    "url": "https://github.com/playola-radio/playola/pull/123",
    "baseRef": "main",
    "headRef": "brian-keane/chapters-flaky-test-fix",
    "commits": 3,
    "currentHeadSha": "aa11bb22…",
    "currentBaseSha": "2f26b5d1…",
    "author": "brian-keane",
    "body": "The PR description, as written on GitHub",
    "additions": 120,
    "deletions": 30,
    "changedFiles": 4,
    "files": [{ "path": "test/setup.ts", "additions": 40, "deletions": 9 }]
  },
  "run": { "…": "run JSON above, or null when the PR has no runs yet" },
  "newerRun": { "…": "run JSON of the most recently created run — only present when it differs from run" }
}
```

Errors: `404 { "error": "pr_not_found" }`, `401`, `503 { "error": "pr_reviewer_unavailable" }`.

### POST `/v1/pr-reviewer/:org/:repo/pulls/:prNumber/runs` — `marge-web`, unchanged

Generate chapters / Generate for latest.

Request body: none.

Response `200`/`201`:

```json
{ "run": { "…": "run JSON above" } }
```

Errors: `404 { "error": "pr_not_found" }`, `422 { "error": "empty_diff" }`, `401`, `503 { "error": "pr_reviewer_unavailable" }`.

### GET `/v1/pr-reviewer/runs/:runId` — `marge-web`, unchanged

Run polling while `queued` or `generating`.

Request body: none.

Response `200`:

```json
{ "run": { "…": "run JSON above" } }
```

Errors: `404 { "error": "run_not_found" }`, `401`, `503 { "error": "pr_reviewer_unavailable" }`.

### POST `/v1/pr-reviewer/runs/:runId/retry` — `marge-web`, unchanged

Retrying a failed **generation** (unrelated to threads).

Request body: none.

Response `200`:

```json
{ "run": { "…": "run JSON above" } }
```

Errors: `404 { "error": "run_not_found" }`, `409 { "error": "run_not_failed" }`, `401`, `503 { "error": "pr_reviewer_unavailable" }`.

### GET `/v1/pr-reviewer/runs/:runId/chapters` — `marge-web`, unchanged

The full reading document for a `ready` run, plus the caller's reviewed marks; `document.chapters[].key`, `steps[]` and their files are what anchors point at.

Request body: none.

Response `200`:

```json
{
  "run": { "…": "run JSON above" },
  "document": { "…": "the stored chapters document, verbatim" },
  "reviewed": ["setup-timeouts", "retry-logic"]
}
```

Errors: `404 { "error": "run_not_found" }`, `409 { "error": "run_not_ready", "run": { "…": "run JSON above" } }`, `401`, `503 { "error": "pr_reviewer_unavailable" }`.

### GET `/v1/pr-reviewer/runs/:runId/files?path=<path>` — `marge-web`, unchanged

Full markdown file text at the run's pinned `headSha`.

Request body: none.

Response `200`:

```json
{ "path": "README.md", "text": "…whole file…" }
```

Errors: `404 { "error": "file_not_available" }`, `404 { "error": "run_not_found" }`, `401`, `503 { "error": "pr_reviewer_unavailable" }`.

### PUT `/v1/pr-reviewer/runs/:runId/chapters/:chapterKey/reviewed` — `marge-web`, unchanged

Idempotently mark a chapter reviewed for the calling user.

Request body: none.

Response `204`: empty body.

Errors: `404`, `401`, `503 { "error": "pr_reviewer_unavailable" }`.

### DELETE `/v1/pr-reviewer/runs/:runId/chapters/:chapterKey/reviewed` — `marge-web`, unchanged

Idempotently clear a chapter's reviewed mark.

Request body: none.

Response `204`: empty body.

Errors: `404`, `401`, `503 { "error": "pr_reviewer_unavailable" }`.

### POST `/v1/auth/google/signin` — `marge-web`, unchanged

Existing Google sign-in; exchanges a Google authorization code for a marge JWT (`server/src/api/auth/auth.api.ts`).

Request:

```json
{ "code": "google-authorization-code" }
```

Response `200`:

```json
{ "margeToken": "<JWT>" }
```

Errors: `400 { "error": "invalid_request" }`, `401 { "error": "sign_in_failed" }`, `403 { "error": "not_approved" }`.

### GET `/v1/me` — `marge-web`, unchanged

Existing identity check used by `ProtectedRoute` (`server/src/api/user/user.api.ts`).

Request body: none.

Response `200`:

```json
{ "user": { "email": "user@playola.fm", "name": "User Name", "iat": 1795380000, "exp": 1795989600 } }
```

Errors: `401 { "error": "unauthorized" }`.

## Client-side model changes

- **New:** `Thread` (including `chapterNumber: number | null`), `ThreadMessage`, `ThreadAnchor`, `Lookup` types in `client/src/Services/PrReviewerService.ts` matching the JSON above, and service functions for the five new endpoints.
- **Stored in the browser only:** unread state in `localStorage` under one key per signed-in email, mapping `thread.id` → the `id` of the last assistant message the reader has seen. An assistant message newer than that is "New" / "Answer ready". Nothing about reading is sent to the server.
- **Component state only (lost on reload):** the current line selection, open composers and their draft text, which threads are expanded, whether the side panel is open, and whether the "resolved" / "earlier revisions" folds are open.
