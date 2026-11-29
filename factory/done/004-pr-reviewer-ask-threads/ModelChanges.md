# 004 — PR Reviewer ask: model changes

Two new tables in marge-web's Postgres, one new migration (`server/src/db/migrations/20261127000000-pr-reviewer-threads.cjs`), no backfill. Naming follows 003's migration (snake_case, `created_at`/`updated_at`, cascade from `pr_reviewer_runs`). Nothing existing changes.

## `pr_reviewer_threads` — new

One row per conversation. Like `pr_reviewer_runs`, the row is also the job: `status`, the lease columns and `attempt` drive the in-process ask worker.

| column | type | null | default | value comes from |
|---|---|---|---|---|
| `id` | UUID, PK | no | `gen_random_uuid()` | generated |
| `run_id` | UUID, FK → `pr_reviewer_runs(id)` ON DELETE CASCADE | no | — | the path's `:runId` at creation; threads belong to the run they were asked on |
| `user_email` | TEXT | no | — | lowercased JWT `email`; the only owner and the only reader |
| `anchor` | JSONB | no | — | the request: `{ kind: "general" }`, `{ kind: "chapter", chapterKey }` or `{ kind: "lines", chapterKey, step, path, side, start, end }`, validated against the run's document |
| `status` | TEXT | no | — | `queued` on create / follow-up / Ask again; the worker sets `asking`, then `answered` or `failed` |
| `activity` | TEXT | yes | NULL | the worker, while `asking` ("Reading index.ts…"); stored (not in memory) so any server instance can serve the poll; cleared when the thread settles or is re-queued |
| `failure` | TEXT | yes | NULL | the worker, a plain-English line when `failed`; cleared on re-queue |
| `resolved_at` | TIMESTAMPTZ | yes | NULL | PUT `.../resolved` sets it (keeping an existing value); DELETE `.../resolved` and any follow-up clear it. Served as `resolved: boolean` |
| `lease_token` | UUID | yes | NULL | the worker; a fresh token per claim, fencing every later write exactly like 003's runs |
| `lease_expires_at` | TIMESTAMPTZ | yes | NULL | the worker's heartbeat; an expired lease is reclaimed |
| `attempt` | INTEGER | no | 0 | the worker; bounds automatic reclaims after a crash or redeploy (2 attempts); reset to 0 on every re-queue |
| `created_at` / `updated_at` | TIMESTAMPTZ | no | — | standard |

Indexes:
- `(run_id, user_email, created_at)` — the per-PR list (runs for the PR → this user's threads on them).
- `(status, lease_expires_at)` — the worker's claim/reclaim query and the 3-in-flight count (`status IN ('queued','asking') AND user_email = $1` touches only the small active set).

## `pr_reviewer_thread_messages` — new

The conversation, in order. Append-only except for one case: Ask again on a failed thread rewrites the unanswered last user message.

| column | type | null | default | value comes from |
|---|---|---|---|---|
| `id` | UUID, PK | no | `gen_random_uuid()` | generated; the client's unread marker points at it |
| `thread_id` | UUID, FK → `pr_reviewer_threads(id)` ON DELETE CASCADE | no | — | the thread |
| `seq` | INTEGER | no | — | 1-based position in the thread (next = max + 1, in the same transaction) |
| `role` | TEXT | no | — | `user` (the request) or `assistant` (the worker) |
| `body` | TEXT | no | — | the question as sent (trimmed), or the model's markdown answer; NUL characters stripped before storing, as 003's stage cache does |
| `lookups` | JSONB | yes | NULL | assistant only: the lookups that succeeded, `[{ kind: "read", path, ref, start, end } \| { kind: "search", pattern, path? } \| { kind: "list", path }]` |
| `model` | TEXT | yes | NULL | assistant only: `llm.model` at answer time — shown on the answer, and it changes whenever the configured model does, so it can't be derived later |
| `created_at` | TIMESTAMPTZ | no | — | standard; for Ask again, reset to the time of the re-send |

Unique index `(thread_id, seq)` — ordering, the batch message load (`thread_id = ANY($ids) ORDER BY thread_id, seq`), and finding the tail on Ask again.

## Considered and left out

- **`org`, `repo`, `pr_number`, `head_sha` on threads** — all on the run; the list joins `pr_reviewer_runs`. Copying them would be a second source of truth.
- **A visibility / shared flag** — sharing is a later slice; `user_email` ownership is what a later flag would build on. Nothing reads one today.
- **`read_at` / unread state** — the owner chose browser-only unread (localStorage).
- **`deleted_at`** — no delete in this slice.
- **`cancelled` status / cancel request column** — no cancel in this slice.
- **Chapter headline, chapter number or quoted lines on the anchor** — derivable from the thread's own run's document; the API computes `chapterNumber` from it on read, and the earlier-revision panel deliberately doesn't quote lines.
- **`prompt_version`, token usage, `duration_ms`, turn count on messages** — nothing shows them; they go on one structured log line per answer. Duration on screen is derived from the two messages' `created_at`.
- **`failure_detail`** — the underlying (redacted) error is logged, not stored; the UI shows only the one-line `failure`.
- **`message_count` / `last_message_at` on threads** — derivable from the messages.
- **`updated_at` on messages** — the only edit (Ask again) resets `created_at`, which is the time the UI needs.
- **A separate jobs table, or a retry counter for the user** — the thread row is the job; Ask again re-queues it.
- **An hourly cap or per-thread message cap table/columns** — owner decision: only the 4,000-character and 3-in-flight caps, both computed from existing data.
