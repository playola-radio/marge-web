# Demo Environment

## What this is

One local copy of marge (Postgres, API server and website) for recording the factory's demo videos. It runs
in Docker on this machine and never writes to production. The only time it talks to production is to read a
copy of the production database, in a read-only session.

It runs the code that is checked out when you bring it up. To record a branch, check it out first, then
bring the environment up.

## Prerequisites

- Docker Desktop, running (Docker Compose v2).
- `make` and `curl`.
- Optional, for real data: `MARGE_PROD_DATABASE_URL`, the production database's connection string.
  - Where to get it: Render dashboard → `marge-api-db` → **Connect** → **External Database URL**.
  - Where it lives: `~/factory/secrets.env`, which the factory sources. `make demo-env` picks out just this one line (it never
    sources the file) if the variable is not already set:
    ```bash
    MARGE_PROD_DATABASE_URL=postgres://<user>:<password>@<host>.render.com/<db>
    ```
  - Never commit it. Without it, the environment comes up with sample data instead.

No other secret is needed: no GitHub App key and no Anthropic API key. The demo server uses fixed,
local-only values (`JWT_SECRET=demo-secret`, `FACTORY_REPORT_TOKEN=demo-factory-token`), the PR reviewer
runs on offline stand-ins (see [PR reviewer](#pr-reviewer)), and the server never sees a production secret:
`docker-compose.demo.yml` lists every variable it gets.

## Bring it up

```bash
make demo-env
```

It starts Postgres, rebuilds the `marge_demo` database (from production or sample data), builds the server and
website from the checked-out code, runs migrations, resets the PR reviewer's canned pull requests, waits until
everything answers, then prints the URLs. It fails loudly if the PR reviewer or its questions are off (their
endpoints answer 503): it checks both `GET …/pulls/42/runs/latest` and `GET …/pulls/42/threads` before it reports ready.
First run takes about a minute (image builds); a re-run takes a few seconds. It is safe to re-run at any time;
each run starts the database over.

Record at: **http://localhost:5180/dev-user**. It signs you in as `dev@marge.local` and opens `/home`;
the Software Factory is at http://localhost:5180/factory.

| Piece    | Address                                              |
| -------- | ---------------------------------------------------- |
| Website  | http://localhost:5180                                |
| API      | http://localhost:3030 (health: `/v1/healthCheck`)    |
| Postgres | `postgres://postgres:demo@localhost:5433/marge_demo` |

Logs: `docker compose -p marge-demo -f docker-compose.demo.yml logs -f`.

## PR reviewer

The server runs the PR reviewer (design 003) with two offline stand-ins, set in `docker-compose.demo.yml`:

- `PR_REVIEWER_GITHUB=fake`: canned pull requests (`server/src/lib/prReviewer/demoFixture.ts`) in place of
  GitHub. Each is built into a real git repository inside the server container, with fixed authors and dates
  (the same commit IDs on every reset), and served to the git cache over `file://`. No network, no token.
- `PR_REVIEWER_LLM=fake`: scripted answers in place of the LLM, written from the pull request's own commits. One
  chapter per commit, headed by its subject and introduced by its message, lockfiles left out ("not in a
  chapter"), and a 1.5 s pause per answer so the stage progress shows on screen.
- The same fake answers **questions** (design 004). Each question runs the real ask worker and tool loop: the fake
  makes one real lookup (it lists the repo root, read from the git cache at the run's pinned head, so the thread
  shows the activity "Listing the repo root…" for 1.5 s), then answers `Fake answer to: <the question's first 60
  characters>`, recorded as having checked one folder. While `make demo-llm-outage` is on, every question fails
  with "The model couldn't be reached."; `make demo-llm-restore`, then Ask again answers it.

| Pull request                                        | Use it for                     |
| --------------------------------------------------- | ------------------------------ |
| `playola-demo/station-scheduler` **#42**, 4 commits | reading, reviewing, a new push |
| `playola-demo/station-scheduler` **#43**, 2 commits | a failed run and **Retry**     |

Record at **http://localhost:5180/pr-reviewer/playola-demo/station-scheduler/pulls/42** after signing in
at `/dev-user`. For each Done-when item:

1. **First visit generates.** Open #42; the stages tick through until the chapters show.
2. **The finished page.** Summary, chapters with diffs, and `package-lock.json` under "not in a chapter".
   Chapter 4 changes `docs/api.md`, which renders as markdown (**Rendered / Code** per block).
3. **Reviewed marks persist.** Mark a chapter, refresh.
4. **A second user.** In a second browser profile (separate storage), open
   http://localhost:5180/dev-user?as=second (`dev2@marge.local`), then #42: same chapters, no new
   generation, its own marks.
5. **A new push.** `make demo-pr-push` moves #42's branch to one more commit ("Cap the top-songs list at
   ten"). Reload: the page says the chapters are for an older revision; **Generate for latest**.
6. **Failure and Retry.** `make demo-llm-outage`, then open #43: the summary stage fails, the runner retries
   twice (about 45 s), and the page shows the failure. `make demo-llm-restore`, then **Retry**: only the
   summary runs again.
7. **Survives a redeploy.** `make demo-clear-git-cache` and/or
   `docker compose -p marge-demo -f docker-compose.demo.yml restart server`, then reload #42.

### Questions (design 004)

Questions need a ready run: open #42 first so its chapters are generated (Chapter order). Every answer comes
from the fake LLM above, so it reads `Fake answer to: …`, written by `fake`, "Checked 1 folder". For each
Done-when item:

1. **Lines.** Click a line number in a chapter's diff, shift-click another in the same block, type, **Ask**: the
   thread shows "Asking… Listing the repo root…", then the answer, without a refresh.
2. **Follow-up.** Type in the thread's "Ask a follow-up…" box and **Ask**; the answer appends to the same thread.
3. **Chapter.** **Ask about this chapter** at the card's foot; ask twice to stack two threads.
4. **Whole PR.** Type in the rail's "Ask anything about this PR…" box and press ⌘↵: the side panel opens. Esc or ✕
   closes it; its rail row reopens it.
5. **List and unread.** Collapse a thread (▴) before its answer arrives: the rail row and marker say
   **Answer ready**; opening it shows **New**.
6. **Resolve.** **Mark resolved** folds the thread to its marker and its row under "N resolved"; **Reopen** undoes it.
7. **Refresh.** Ask, reload while it says Asking…: the thread is there and gets its answer.
8. **Failure.** `make demo-llm-outage`, ask: "Couldn't answer this. The model couldn't be reached." with the
   question back in the box. `make demo-llm-restore`, then **Ask again**.
9. **Limits.** Paste over 4,000 characters (counter, ⌘↵ does nothing). Send three rail questions quickly, then a
   fourth: "You already have 3 questions being answered…" and the text stays.
10. **Privacy.** In a second browser profile, http://localhost:5180/dev-user?as=second, then #42: no threads.
11. **New revision.** `make demo-pr-push`, reload: the older-revision banner with the questions note.
    **Generate for latest**; the rail lists the earlier threads under "N on earlier revisions" (tagged
    `at <sha>`), and each opens read-only in the side panel.
12. **Loading.** "Loading your questions…" shows briefly on every visit. To see "Couldn't load your questions."
    and **Try again**, fail the `…/pulls/42/threads` request in the browser (DevTools → Network → Block request
    URL), reload, then unblock it and click **Try again**.

The endpoints can also be driven with `curl` and the dev user's token
(`curl -X POST http://localhost:3030/v1/auth/dev-login`): `POST /v1/pr-reviewer/runs/<runId>/threads` with
`{"anchor":{"kind":"general"},"question":"…"}` asks, and `GET /v1/pr-reviewer/playola-demo/station-scheduler/pulls/42/threads`
lists. Each settled answer logs one `pr_reviewer_ask {…}` line (`docker compose -p marge-demo -f
docker-compose.demo.yml logs server | grep pr_reviewer_ask`).

`make demo-env` resets all of this: the canned repositories, the git cache and the outage switch.

## Software Factory

Sign in at http://localhost:5180/dev-user, then:

- **http://localhost:5180/factory**: the builds in flight from the latest report. Each row's title opens its build
  page; the **History** link beside the heading opens History.
- **http://localhost:5180/factory/history**: every build the factory has reported, in flight on top, ended below
  (newest start first). Clicking a row opens the build; a pill with ↗ opens the pull request on GitHub in a new tab.
- **`http://localhost:5180/factory/builds/<run>`**: one build: status, repo, start and how long it took, its pull
  requests with their outcomes and links, and every event, newest first, grouped by day.

With sample data, these builds are on History (the links go to real-looking GitHub addresses that may not exist):

| Build                       | Shows                                                                                           | Run id                                 |
| --------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------- |
| 014 Recorded shows          | in flight, Needs you, with its reason; #806 merged, #812 opened                                 | `98093cbb-16c0-43a9-b026-cc9b1d91c47a` |
| 004 Notify on pause         | in flight, No progress; refused for space partway                                               | `3f0e2a51-7b8c-4d2e-9a61-0c5d8e7f1b24` |
| 004 Pr reviewer ask threads | Done; two merged pull requests with links                                                       | `c8a3393e-39cf-516b-aac6-3dcd077a2b66` |
| 003 Pr reviewer read        | Abandoned; PR 1 merged with no stored link (Find on GitHub), PR 2 closed #25, PR 3 never opened | `0bedfdf7-4091-518f-a981-ad8912b3f373` |
| 007 Voicetrack editor       | Abandoned; closed #398                                                                          | `6d6e34b3-3b79-5c62-bc5b-04b725e5b29f` |
| 008 Show notes              | Done; opened with no stored link and no safe search: No link stored                             | `537ff7e7-970b-5ff2-ade9-ef7561a9bff2` |
| 003 Space check             | No outcome, no pull requests (—)                                                                | `08bddfb1-d807-53e6-89ff-06e8be1c1ff7` |

`012 Station search` (`e4e7a103-6d0a-5054-9df2-f518152f7fd1`) was only ever refused for space, so it is not on History,
but http://localhost:5180/factory/builds/e4e7a103-6d0a-5054-9df2-f518152f7fd1 still opens its page. An address that
isn't a build, such as http://localhost:5180/factory/builds/nope, shows "No such build".

Not in the sample data: more than 100 ended builds (the cap note) and the out-of-date banner, which needs the
factory's last report to be over 3 minutes old. For the banner, wait 3 minutes after `make demo-env` and reload
History or a build in flight. Their exact behaviour is covered by the client's tests.

### Repos (design 006)

- **http://localhost:5180/factory/repos**: every repo the factory builds in, one row per repo and one column per
  requirement (met ✓, missing ×, not checked yet –), with **Repos** beside **History** on `/factory`. Each row
  opens its repo page; **GitHub ↗** opens the repo on GitHub in a new tab. Under 768 px wide the grid becomes cards.
- **`http://localhost:5180/factory/repos/<owner>/<name>`**: one repo: what is missing, met and not checked yet, the
  steps you do on GitHub yourself, and the fix prompt with **Copy prompt**.

`make demo-env` checks `GET /v1/factory/repos` answers (not 503) before it reports ready. With sample data the
report has six requirements and five repos (`playola-radio/…`):

| Repo                    | Shows                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------- |
| `playola`               | All met: no steps, no prompt                                                           |
| `playola-radio-ios`     | 2 missing: Push access (a GitHub step for you) and QA section (the fix prompt)         |
| `playola-radio-android` | 3 missing, all in the repo: a prompt that adds three things, no steps                  |
| `marge-web`             | 2 missing on base `main`                                                               |
| `factory`               | 3 missing, and Design canvas not checked yet: the column reads "New · not checked"     |

Each repo's `checkedAt` in the seed is shifted to the moment of seeding, so the pages read "checked N min ago".
An address that isn't a factory repo, such as http://localhost:5180/factory/repos/playola-radio/old-station-app,
shows "Not a factory repo".

With a production copy, these pages read **Not connected yet** until the factory machine sends repo checks in its
report. Not in the sample data: many requirements (add them to `catalog.requirements` in
`scripts/demo-seed.json`: at 15 the columns shrink to 64 px and the headers wrap; past 15 the grid scrolls sideways), the out-of-date banner (as above, wait 3 minutes) and "Couldn't
load the repos" (stop the server: `docker compose -p marge-demo -f docker-compose.demo.yml stop server`, then reload).

### Adding a repo (design 006)

Needs Node (18 or later) on this machine, for this step only. **Repos** has **Add repo** once the factory has
reported; it opens **http://localhost:5180/factory/repos/add**. Type an address (`github.com/owner/name` or
`owner/name`), tick or leave **Greptile is installed on this repo**, then **Check repo**: the check's page
(`/factory/repos/checks/<id>`) says "Checking…" and lists every requirement with –. Nothing answers it until you
play the factory machine:

```bash
make demo-factory-answer
```

It pushes `scripts/demo-seed.json` through `POST /v1/factory/sync`, reads the add requests waiting in the answer,
then pushes the seed again with one answer per request, and prints what it answered ("No add requests waiting."
when there are none). The check's page updates by itself within 5 s.

| You send                                     | The answer                                                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| a repo named `does-not-exist` (any owner)    | **Couldn't open**, with **Fix the address**                                                       |
| any other repo, Greptile box ticked          | **Added**, every requirement met; the repo is listed on Repos from that push on                   |
| any other repo, Greptile box not ticked      | **Not added**, missing Greptile (a step for you), the QA section and the demo env (the fix prompt) |

- **Already a factory repo.** `playola-radio/marge-web` (any case) is in the seed, so the form says it is one,
  with **Open it**, and sends nothing. A malformed address, such as `not a repo`, shows "Use github.com/owner/name
  or owner/name." and sends nothing.
- **Same check again.** Sending a repo that already has a check waiting opens that check.
- **No answer.** Send a repo and don't run `make demo-factory-answer` for 15 minutes: the page shows "No answer
  from the factory machine" with **Send again**. A late answer still shows: `ID=<check id> REPO=<owner/name>
  make demo-factory-answer` (add `GREPTILE=yes` for a ticked box), where the id is the last part of the check
  page's address.
- **Out of date.** Once the last push is over 3 minutes old, a waiting check shows the banner "The factory machine
  hasn't reported for N min."
- **Recent checks.** The form lists the checks of the last 7 days; an id that isn't one, such as
  http://localhost:5180/factory/repos/checks/00000000-0000-4000-8000-000000000000, shows "This check is gone".
- **Not connected yet.** Only with a production copy that has no repo checks in it.

Each run starts from the seed, so only the repos added by the latest run stay listed on Repos. `make demo-env`
also checks `GET /v1/factory/repo-checks/<id>` answers (404 for no such check, not 503) before it reports ready.

### Answering a waiting build (owner answers)

The sample data has a third build, **015 Station analytics**, that is `needs_you` with an owner blocker. It can be
answered in two places, with the same note not to paste secrets and the same **Send**:

- **On the list**, http://localhost:5180/factory: the box is in the build's row, under its message. Send an answer:
  the box gives way to a card with your answer and "Sent — waiting for the factory to pick it up".
- **On its page** (click the row's title): **Your answer** has the same box. A sent answer appears in the list under
  it, and **Send** stays disabled while it waits.

014 Recorded shows also needs you, but only to merge: its row has **Open PR** and no box. `make demo-env` checks that
`GET /v1/factory/snapshot` carries `answers` before it reports ready. Then play the factory machine:

```bash
make demo-factory-answer
```

It reads the owner answers waiting in the sync reply and pushes the seed again with each one reported as
`committed` (a made-up branch and commit) and its build as **Running**. The list updates by itself within 30 s: the
row turns Running and its answer area goes away. The build page updates within 5 s: the answer reads "Committed to
factory/015-station-analytics/pr-1" with a branch and a commit link, and the box goes away too. Run `make demo-env`
to get the waiting build back.

Leave an answer for 15 minutes without that and it reads "The factory hasn't picked this up in 15 minutes — is it
running?", with the box open again to send another. Only the sample
data has this build; a production copy shows the box only for a build the real factory reports as waiting.

## Data

**With `MARGE_PROD_DATABASE_URL` set: a read-only copy of production.** Render has no read replica for this
database (free plan), so the copy is read from the primary:

- `pg_dump` and the snapshot read run with `default_transaction_read_only=on`, so production refuses any
  write in those sessions. `pg_dump` only reads anyway.
- The copy streams straight into the local `marge_demo` database inside the demo Postgres container; nothing
  is written to disk in the repo.
- The relay's pending sign-in sessions in `kv_store` (sealed OAuth codes) are left out. Only the
  `factory:snapshot` row is copied and available through `GET /v1/factory/snapshot` after sign-in.
  `/factory` shows the builds in that report; History and the build pages show the factory's events and reports.
- Migrations then run on top, so a branch with a new migration demos against production data plus its change.

**Without it: sample data.** After the server starts, the script sends `scripts/demo-seed.json` through the real
`POST /v1/factory/sync` endpoint: a report with two builds in flight, plus 84 events and 12 pull request reports
that tell the story of those two and six earlier builds, and the requirements and five repos' checks shown on
Repos. See [Software Factory](#software-factory).

Either way, sign-in uses the dev user (`/dev-user`, only on in development mode), so no Google account or
allow-list is involved.

**Isolation from other local environments:**

| Thing           | Demo value                               | `make launch` / others        |
| --------------- | ---------------------------------------- | ----------------------------- |
| Compose project | `marge-demo` (`docker-compose.demo.yml`) | the checkout's directory name |
| Docker volume   | `marge-demo_pgdata`                      | `<project>_pgdata`            |
| Database        | `marge_demo`                             | `margedev`                    |
| Postgres port   | `127.0.0.1:5433`                         | 5432                          |
| API port        | `127.0.0.1:3030`                         | 3000                          |
| Website port    | `127.0.0.1:5180`                         | 5173                          |

All ports bind to `127.0.0.1` only.

## Reset / tear down

```bash
make demo-env-down
```

Stops and removes the demo containers and deletes the `marge-demo_pgdata` volume. The next `make demo-env`
starts from nothing.
