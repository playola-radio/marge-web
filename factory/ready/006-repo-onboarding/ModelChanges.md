# 006 — Model changes

No table, column or migration. Everything this design stores goes in the existing `kv_store` table
(`key text`, `val text`, `expires_at timestamptz`).

## `kv_store` row `factory:snapshot` (existing, design 002)

Unchanged in shape and TTL. It is the latest push's `catalog` and `snapshot`, stored whole, so it now also holds
`catalog.requirements` and `snapshot.repos` (ApiContract.md). Each push replaces it.

## `kv_store` row `factory:onboard_requests` (new)

| Field               | Type                   | Null | From                                                                     |
| ------------------- | ---------------------- | ---- | ------------------------------------------------------------------------ |
| `id`                | lower-case UUID        | no   | the server, on `POST /v1/factory/repo-checks`                            |
| `repo`              | `owner/name`           | no   | the user's address, normalised by the server                             |
| `greptileInstalled` | boolean                | no   | the form's checkbox                                                      |
| `sentAt`            | UTC time               | no   | the server's clock on create                                             |
| `answeredAt`        | UTC time               | yes  | the server's clock when the factory's answer arrives                     |
| `result`            | object                 | yes  | the factory's `onboardResults` entry as sent, less its `id`              |

One JSON array, newest first, at most 20 entries, rewritten with a 7-day TTL on every write; entries with `sentAt`
over 7 days old are dropped on read. Losing the row (TTL, a wipe) only loses recent checks; nothing else depends on it.
No backfill.

## Considered and left out

- **A `factory_repos` table, or any list of watched repos in marge.** `watch.json` on the Mac is the list of record
  (Design.md decision 11); marge shows the latest push.
- **A stored `outcome` or `expired` flag on a request.** Derived on read from `result` and `serverNow − sentAt`.
- **A stored "missing" count for Recent checks.** Derived from `result.checks`.
- **Check history per repo.** Out of scope; each push replaces the last.
- **The Greptile attestation per watched repo.** The factory records it when it accepts the repo; marge only passes
  the checkbox along with the request.
- **The base branch on a request.** The factory picks it (Design.md decision 9) and reports it in the result.
