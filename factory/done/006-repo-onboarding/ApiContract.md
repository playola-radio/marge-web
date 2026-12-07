# 006 — API contract

The factory already pushes its state to marge (design 002). This design adds three things to that push and gives it a
use for its answer:

- **The requirement list** (`catalog.requirements`), owned by the factory like its status list.
- **Each watched repo's check results** (`snapshot.repos`), with the fix prompt the factory wrote.
- **Answers to add requests** (`onboardResults`), and in return marge's answer to the push lists the requests still
  waiting (`onboardRequests`).

```
/factory/repos, /factory/repos/<owner>/<name>,
/factory/repos/add         ──GET  /v1/factory/repos──────────────▶  kv_store factory:snapshot + factory:onboard_requests
/factory/repos/add         ──POST /v1/factory/repo-checks────────▶  kv_store factory:onboard_requests
/factory/repos/checks/<id> ──GET  /v1/factory/repo-checks/:id────▶  the same, every 5 s until answered
/factory                   ──GET  /v1/factory/snapshot───────────▶  unchanged
factory watch (Mac)        ──POST /v1/factory/sync───────────────▶  changed: carries requirements, repos, answers;
                           ◀──200 { onboardRequests } or 204─────   answers with the requests still waiting
```

The sending side (running checks, writing prompts, cloning an accepted repo and adding it to `watch.json`) is built in
the factory repo from its own spec (Design.md decision 2). Until it ships, a push carries no `catalog.requirements`,
and the Repos pages read "Not connected yet".

The three new endpoints use the existing `authenticate` middleware (`Authorization: Bearer <marge token>`), answer
errors as `{ "error": "<code>" }`, and, like `GET /v1/factory/snapshot`, are not rate limited. A `401` on any of them
clears the stored session and goes to sign-in, then back to the page. No answer within 15 s counts as a `500`.

Every time is a UTC time as defined in `factory/done/002-factory-overview/ApiContract.md` (ISO 8601 ending `Z`).

## The sync body (changed)

Additions only; everything in design 002 stays as it is.

```json
{
  "catalog": {
    "statuses": [ … ],
    "requirements": [
      {
        "id": "marge_watson_push",
        "title": "Push access",
        "description": "marge-watson can push branches and open pull requests.",
        "scope": "github"
      },
      {
        "id": "qa_section",
        "title": "QA section",
        "description": "A “## QA” section in CLAUDE.md or AGENTS.md: how to run the tests and the linter, and how to record proof a change works.",
        "scope": "repo"
      }
    ]
  },
  "snapshot": {
    "builds": [ … ],
    "counts": { … },
    "repos": [
      {
        "repo": "playola-radio/playola-radio-ios",
        "base": "develop",
        "baseSha": "9c1e7b2",
        "checkedAt": "2026-12-03T18:39:10.000Z",
        "checks": [
          {
            "requirementId": "marge_watson_push",
            "status": "fail",
            "detail": "marge-watson has read access only.",
            "step": {
              "title": "Give marge-watson write access",
              "text": "Settings → Collaborators and teams → Add people → marge-watson, role Write. Then wait for the next check.",
              "linkLabel": "Open collaborator settings",
              "url": "https://github.com/playola-radio/playola-radio-ios/settings/access"
            }
          },
          {
            "requirementId": "qa_section",
            "status": "fail",
            "detail": "CLAUDE.md on develop has no “## QA” section.",
            "step": null
          }
        ],
        "fixPrompt": "You are working in playola-radio/playola-radio-ios, on a new branch cut from origin/develop.\n\n…"
      }
    ]
  },
  "events": [ … ],
  "artifacts": [ … ],
  "onboardResults": [
    {
      "id": "6f1d2c8e-0b7a-4c55-9d1e-2a9b3f4c5d6e",
      "outcome": "not_added",
      "base": "main",
      "baseSha": "7d41c0e",
      "checkedAt": "2026-12-03T16:41:52.000Z",
      "checks": [
        { "requirementId": "marge_watson_push", "status": "pass", "detail": null, "step": null },
        {
          "requirementId": "greptile",
          "status": "fail",
          "detail": "You didn't tick “Greptile is installed”, and Greptile hasn't reviewed a pull request here yet.",
          "step": {
            "title": "Install Greptile on this repo",
            "text": "In Greptile → Repositories, add playola-radio/quick-interview-editor. Then check again and tick “Greptile is installed”.",
            "linkLabel": "Open Greptile",
            "url": "https://app.greptile.com/repositories"
          }
        },
        { "requirementId": "qa_section", "status": "fail", "detail": "CLAUDE.md on main has “## Testing” but no “## QA” section.", "step": null },
        { "requirementId": "demo_environment", "status": "fail", "detail": "No factory/DEMO.md on main.", "step": null }
      ],
      "fixPrompt": "You are working in playola-radio/quick-interview-editor, on a new branch cut from origin/main.\n\n…"
    }
  ]
}
```

### `catalog.requirements`: the factory's requirement list

The factory owns the list, its order, and every word on it (Design.md decision 3). To add, reword or reorder a
requirement, change the factory; marge shows it on the next push. Marge never sends a requirement anywhere.

| Field          | Type   | Rule                                                 | Meaning                                                                                                    |
| -------------- | ------ | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `requirements` | array  | optional; when present 1–30 entries                  | The requirements, in the order the columns and lists show them. Absent: the factory predates this design.  |
| `.id`          | string | matches `^[a-z][a-z0-9_]{0,39}$`; unique in the list | What a check's `requirementId` names.                                                                      |
| `.title`       | string | non-empty, ≤ 40 chars                                | Column header and row title ("QA section").                                                                |
| `.description` | string | non-empty, ≤ 300 chars                               | What it asks for, shown on the detail, the check page and the form.                                        |
| `.scope`       | string | `"repo"` or `"github"`                               | `repo`: a file on the base branch, fixed by the prompt. `github`: a setting a person changes (decision 6). |

### `snapshot.repos`: every watched repo's checks

| Field              | Type             | Rule                                                                                 | Meaning                                                                                                                                                                                  |
| ------------------ | ---------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `repos`            | array, ≤ 50      | required when `catalog.requirements` is present, else must be absent; may be empty   | One entry per repo in `watch.json`, in the factory's order.                                                                                                                              |
| `.repo`            | string           | `owner/name`, each part matching `^[A-Za-z0-9_.-]{1,100}$`; unique in the list       | The repo.                                                                                                                                                                                |
| `.base`            | string           | non-empty, ≤ 200 chars                                                               | The branch the factory builds against ("base develop").                                                                                                                                  |
| `.baseSha`         | string or `null` | 7–40 lower-case hex chars when set                                                   | The base commit the checks read ("at 4f2a91c"). `null` before the first check.                                                                                                           |
| `.checkedAt`       | string or `null` | a UTC time                                                                           | When the checks last ran. `null` before the first check.                                                                                                                                 |
| `.checks`          | array, ≤ 30      | each `requirementId` unique and present in `catalog.requirements`; may be empty      | The latest result per requirement. A requirement with no entry is "Not checked yet": one added since the last check (Design.md decision 4).                            |
| `..requirementId`  | string           | see above                                                                            | Which requirement.                                                                                                                                                                       |
| `..status`         | string           | `"pass"` or `"fail"`                                                                 | Met or Missing.                                                                                                                                                                          |
| `..detail`         | string or `null` | ≤ 300 chars; `null` allowed only on `pass`                                           | Why it's missing ("No factory/DEMO.md on develop.").                                                                                                                                     |
| `..step`           | object or `null` | required on a `fail` of a `github` requirement, `null` otherwise                     | The numbered step under "Steps for you".                                                                                                                                                 |
| `...title`         | string           | non-empty, ≤ 80 chars                                                                | "Give marge-watson write access".                                                                                                                                                        |
| `...text`          | string           | non-empty, ≤ 400 chars                                                               | What to do, in plain English.                                                                                                                                                            |
| `...linkLabel`     | string           | non-empty, ≤ 40 chars                                                                | The link's text.                                                                                                                                                                         |
| `...url`           | string           | starts `https://`, ≤ 500 chars                                                       | Opens in a new tab.                                                                                                                                                                      |
| `.fixPrompt`       | string or `null` | ≤ 16,384 chars; non-empty exactly when a `repo`-scope check fails                    | The one prompt that fixes every missing `repo` requirement (decision 5). Never mentions a `github` requirement.                                                                          |

### `onboardResults`: answers to add requests

Optional; absent or empty when there is nothing to report. The factory resends an answer on every push until a push
carrying it gets `200` or `204`.

| Field        | Type             | Rule                                                                             | Meaning                                                                                                                                                                      |
| ------------ | ---------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onboardResults` | array, ≤ 20  | optional                                                                         | Answers, any order.                                                                                                                                                          |
| `.id`        | string           | lower-case UUID; unique in the list                                              | The request it answers. An id marge doesn't have (gone after 7 days) or has already answered is skipped; the first answer stands.                                            |
| `.outcome`   | string           | `"added"`, `"not_added"` or `"cannot_open"`                                      | Added to `watch.json`; checked and missing something; or GitHub had no such repo or marge-watson can't see it.                                                               |
| `.base`, `.baseSha`, `.checkedAt`, `.checks`, `.fixPrompt` | as in `snapshot.repos` | all present on `added` and `not_added`, with one check per requirement in `catalog.requirements`; `added` has every check `pass` and `fixPrompt` `null`; `not_added` has at least one `fail`; all `null` (`checks` `[]`) on `cannot_open` | The check the verdict rests on. |

**Characters PostgreSQL cannot hold** (NUL, lone surrogates) only matter to the history tables; everything in this
design lives in `kv_store` text and is stored as sent.

## POST /v1/factory/sync

**Repo:** `marge-web` (`server/`). **Status:** changed. **Caller:** `factory watch` on the factory machine, and
`make demo-env`'s sample data. Auth, size limit, delivery rules and errors are unchanged from
`factory/done/002-factory-overview/ApiContract.md`. A body breaking any rule above is `400 invalid_sync` and nothing
is stored, as before.

What it stores, in order:

1. History, as before.
2. **Then the answers:** each `onboardResults` entry is written onto its request in `factory:onboard_requests`
   (below). A late answer (after the 15-minute cut-off) is still written:
   the factory may have added the repo, and the page must say so.
3. **Then the latest state**, as before. `catalog.requirements` and `snapshot.repos` ride in the same
   `factory:snapshot` row, since design 002 already stores `catalog` and `snapshot` whole.

Then it answers:

- **`200`** when any request is waiting: no answer yet and sent less than 15 minutes ago, oldest first.

  ```json
  {
    "onboardRequests": [
      {
        "id": "6f1d2c8e-0b7a-4c55-9d1e-2a9b3f4c5d6e",
        "repo": "playola-radio/quick-interview-editor",
        "greptileInstalled": false,
        "sentAt": "2026-12-03T16:41:20.000Z"
      }
    ]
  }
  ```

  The same request is listed on every push until it is answered or 15 minutes old, so the factory must treat a
  request id it is already working on, or has answered, as already handled.

- **`204`** with no body when nothing is waiting, exactly as today. A factory that predates this design keeps working:
  it treats any `2xx` as stored and never sends `catalog.requirements`.

## The stored requests: `kv_store` row `factory:onboard_requests`

One JSON array, newest first, at most 20 entries (the oldest drops off), rewritten with a 7-day TTL on every write.
Entries whose `sentAt` is more than 7 days old are dropped whenever the row is read. No table, no migration
(ModelChanges.md).

```json
[
  {
    "id": "6f1d2c8e-0b7a-4c55-9d1e-2a9b3f4c5d6e",
    "repo": "playola-radio/quick-interview-editor",
    "greptileInstalled": false,
    "sentAt": "2026-12-03T16:41:20.000Z",
    "result": { "outcome": "not_added", "base": "main", "baseSha": "7d41c0e", "checkedAt": "…", "checks": [ … ], "fixPrompt": "…" }
  }
]
```

`result` is `null` until the factory answers. Known limit: a sync and a new request writing the row
in the same moment can lose one of the two writes (a handful of requests a month); a lost answer comes back on the
factory's next push, and a lost request shows as gone when its page next asks.

## GET /v1/factory/repos

**Repo:** `marge-web` (`server/`). **Status:** new. **Callers:** the Repos page, the repo detail page and the Add repo
form, each once when it opens, every 30 s while the tab is visible, and on "Try again".

Response `200`:

```json
{
  "requirements": [
    { "id": "marge_watson_push", "title": "Push access", "description": "marge-watson can push branches and open pull requests.", "scope": "github" }
  ],
  "repos": [
    {
      "repo": "playola-radio/playola-radio-android",
      "base": "develop",
      "baseSha": "4f2a91c",
      "checkedAt": "2026-12-03T18:37:50.000Z",
      "checks": [ … ],
      "fixPrompt": "…"
    }
  ],
  "recentChecks": [
    {
      "id": "6f1d2c8e-0b7a-4c55-9d1e-2a9b3f4c5d6e",
      "repo": "playola-radio/quick-interview-editor",
      "sentAt": "2026-12-03T16:41:20.000Z",
      "outcome": "not_added",
      "missing": 3
    }
  ],
  "receivedAt": "2026-12-03T18:42:31.410Z",
  "serverNow": "2026-12-03T18:42:43.000Z"
}
```

- `requirements` and `repos` are `catalog.requirements` and `snapshot.repos` from the latest push, as sent. Both are
  `null` when no push has carried them yet: the pages read "Not connected yet".
- `recentChecks` is the stored requests, newest first, each with its `outcome`
  (see "Outcome" below) and `missing`: the number of `fail` checks, `0` unless `not_added`. The form's "Recent checks".
- `receivedAt` is when the latest push arrived (`null` if never). The pages are out of date when
  `serverNow − receivedAt` is more than 3 minutes, as in design 002.
- The repo detail page finds its repo in `repos` by `owner/name`, case-insensitive. None: "Not a factory repo".

| Status | Body                            | When                     | Page shows      |
| ------ | ------------------------------- | ------------------------ | --------------- |
| `401`  | `{"error":"unauthorized"}`      | no valid marge token     | sign-in         |
| `500`  | `{"error":"internal_error"}`    | the server failed        | "Couldn't load" |

## POST /v1/factory/repo-checks

**Repo:** `marge-web` (`server/`). **Status:** new. **Caller:** the Add repo form's "Check repo", and "Send again" on
a check with no answer.

Request:

```json
{ "address": "https://github.com/playola-radio/quick-interview-editor", "greptileInstalled": false }
```

`address` is what the user typed. The server accepts `owner/name`, `github.com/owner/name` and
`https://github.com/owner/name`, with or without `www.`, a trailing `/` or `.git`, surrounding spaces, and any further
path (`/tree/main`, `/pulls`) which it drops. Each part must match `^[A-Za-z0-9_.-]{1,100}$`. Marge never asks
GitHub; whether the repo exists is the factory's answer (`cannot_open`).

Response `201`: the new check, shaped as in `GET /v1/factory/repo-checks/:id`. The page goes to
`/factory/repos/checks/<id>`.

| Status | Body                                  | When                                                                                                 | Page shows                                                            |
| ------ | ------------------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `201`  | the check                             | stored                                                                                               | the check page, "Checking…"                                           |
| `200`  | the existing check                    | a check of the same repo (case-insensitive) is still waiting                                         | that check's page; no second request is sent                          |
| `400`  | `{"error":"invalid_address"}`         | `address` missing, not a string, or not a repo address; `greptileInstalled` not a boolean           | "Use github.com/owner/name or owner/name." under the field            |
| `409`  | `{"error":"already_watched"}`         | the repo (case-insensitive) is in the latest push's `snapshot.repos`                                 | "<owner/name> is already a factory repo." with "Open it"              |
| `409`  | `{"error":"not_connected"}`           | no push has carried `catalog.requirements` yet                                                       | Add repo — Not connected yet                                          |
| `401`  | `{"error":"unauthorized"}`            | no valid marge token                                                                                 | sign-in                                                               |
| `500`  | `{"error":"internal_error"}`          | the server failed                                                                                    | "Couldn't send. Try again." under the button; the form keeps its input |

## GET /v1/factory/repo-checks/:id

**Repo:** `marge-web` (`server/`). **Status:** new. **Caller:** the check page, once on open and every 5 s while the
outcome is `checking` or `no_answer` and the tab is visible; it stops asking once there is an answer (`added`,
`not_added`, or `cannot_open`).

Response `200`:

```json
{
  "check": {
    "id": "6f1d2c8e-0b7a-4c55-9d1e-2a9b3f4c5d6e",
    "repo": "playola-radio/quick-interview-editor",
    "greptileInstalled": false,
    "sentAt": "2026-12-03T16:41:20.000Z",
    "outcome": "not_added",
    "result": { "base": "main", "baseSha": "7d41c0e", "checkedAt": "2026-12-03T16:41:52.000Z", "checks": [ … ], "fixPrompt": "…" }
  },
  "requirements": [ … ],
  "receivedAt": "2026-12-03T16:42:31.410Z",
  "serverNow": "2026-12-03T16:44:00.000Z"
}
```

**Outcome**, worked out by the server: the factory's `result.outcome` once answered (`added`, `not_added`,
`cannot_open`); else `no_answer` when `serverNow − sentAt` is 15 minutes or more; else `checking`. `result` is `null`
unless the outcome is `added` or `not_added`. `requirements` is the latest `catalog.requirements` (titles,
descriptions, scopes for the rows; `null` before any).

| Outcome       | Page shows                                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------- |
| `checking`    | Check result — Checking (with the silent banner when `serverNow − receivedAt` is over 3 minutes)                    |
| `not_added`   | Check result — Not added                                                                                            |
| `added`       | Check result — Added                                                                                                |
| `cannot_open` | Check result — Couldn't open the repo                                                                               |
| `no_answer`   | Check result — No answer                                                                                            |

| Status | Body                          | When                                                   | Page shows                   |
| ------ | ----------------------------- | ------------------------------------------------------ | ---------------------------- |
| `404`  | `{"error":"not_found"}`       | no stored request has that id, or `:id` isn't a UUID    | "This check is gone"         |
| `401`  | `{"error":"unauthorized"}`    | no valid marge token                                   | sign-in                      |
| `500`  | `{"error":"internal_error"}`  | the server failed                                      | "Couldn't load this check"   |

## GET /v1/factory/snapshot

**Repo:** `marge-web` (`server/`). **Status:** unchanged. **Caller:** the `/factory` page, which gains only a link.
It now also returns `catalog.requirements` and `snapshot.repos` inside the stored row, which the overview ignores.
Contract: `factory/done/002-factory-overview/ApiContract.md`.

## Client types (new, in `client/src/Services/FactoryService.ts`)

```ts
export type Requirement = { id: string; title: string; description: string; scope: "repo" | "github" };

export type RequirementStep = { title: string; text: string; linkLabel: string; url: string };

export type RequirementCheck = {
  requirementId: string;
  status: "pass" | "fail";
  detail: string | null;
  step: RequirementStep | null;
};

export type RepoChecks = {
  base: string;
  baseSha: string | null;
  checkedAt: string | null;
  checks: RequirementCheck[];
  fixPrompt: string | null;
};

export type WatchedRepo = RepoChecks & { repo: string };

export type CheckOutcome = "checking" | "not_added" | "added" | "cannot_open" | "no_answer";

export type RecentCheck = { id: string; repo: string; sentAt: string; outcome: CheckOutcome; missing: number };

export type ReposResponse = {
  requirements: Requirement[] | null;
  repos: WatchedRepo[] | null;
  recentChecks: RecentCheck[];
  receivedAt: string | null;
  serverNow: string;
};

export type RepoCheck = {
  id: string;
  repo: string;
  greptileInstalled: boolean;
  sentAt: string;
  outcome: CheckOutcome;
  result: RepoChecks | null;
};

export type RepoCheckResponse = {
  check: RepoCheck;
  requirements: Requirement[] | null;
  receivedAt: string | null;
  serverNow: string;
};
```
