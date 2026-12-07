# 006 — Repo onboarding

**Repo:** `marge-web` (client `client/`, server `server/`). Base branch: `main` (repo default; no `develop`).
**Built on:** `main` @ `e2076d2` (designs 001–005 merged). **Factory read at:** `~/playola/factory` `main` @ `8499fe6`.

## Who and why

**Who:** Brian and the few allowlisted Playola operators from design 001, mostly on desktop.

**Intent:** One page that lists every repo the factory builds in, shows which of the factory's requirements each one
meets, and lets a user add a new repo: the factory checks it and either starts watching it or rejects it with the full
list of what is missing and one prompt to paste into an agent in that repo. When a requirement is added later, the same
page shows at a glance which repos now miss it.

**Out of scope:**

- **The factory side** (the requirement list, running checks, handling an add request, writing the prompt, adding the
  repo to `watch.json`): built in the factory repo from its own spec (decision 2).
- Removing a repo, changing a repo's base branch, pausing a repo, "Check again now" for an onboarded repo, waivers for
  a requirement, editing requirements from marge, check history.
- Running `make demo-env` or a build as part of the check: every check is a static look at the repo or GitHub.

**Realistic sizes:**

- Onboarded repos: 2 today, up to about 12.
- Requirements: 6 at launch, up to about 15.
- Add requests: a handful a month; marge keeps the last 20 for 7 days.
- A combined prompt: up to about 4 KB.

## Screens

Canvas: `design/marge.pen`, zones "006 — Repos", "006 — Repo detail", "006 — Add repo", "006 — Check result" and
"006 — Overview with Repos". Every state is drawn at desktop (1440 wide) and phone (390 wide). All screens keep the 001
header (email, Sign out). On desktop the header's crumbs read "marge / Software Factory / Repos …"; on a phone it shows
one back link ("← Factory" or "← Repos") and Sign out.

The Repos list, the repo detail and the Add repo form all read `GET /v1/factory/repos`: once when they open, every 30 s
while the tab is visible, and on "Try again". "Updated N ago" is the time since the factory's latest report.

### Repos

**Address:** `/factory/repos` (signed in only, as in 001).
**Reached by:** the "Repos" link beside the `/factory` heading, the "Repos" crumb on every other 006 page, "Back to
Repos" on a check or a repo that isn't a factory repo, or the address directly.
**Left by:**

- A row (a card on a phone) opens that repo's detail.
- "GitHub ↗" on a row opens the repo on GitHub in a new tab and doesn't open the row.
- "Add repo" opens `/factory/repos/add`.
- "Software Factory" in the header goes to `/factory`; "← marge" goes to `/home`. On a phone "← Factory" goes to
  `/factory`.
- "Sign out" goes to `/`.

**What it shows.** A count line ("All met 1 · Missing something 4 · 6 requirements"), then on desktop a grid: one row
per repo in the factory's order, one column per requirement in the factory's order. A column header is the
requirement's title and its kind ("GitHub · you fix" or "In repo · prompt"). A row shows the repo's short name, "GitHub
↗", "base develop · checked 3 min ago", one cell per requirement (Met: green check; Missing: sun ×; Not checked yet:
–), and ends with "N missing", "All met" or "Not checked yet" (decision 22). With more requirements than fit, columns shrink to 64 px, headers wrap to two
lines, and then the grid scrolls sideways with the repo column pinned (decision 20; not drawn separately: same table layout as Repos — normal with 64 px minimum requirement columns, two-line wrapped headers, and horizontal scroll on the wrapper with the 280 px repo column pinned). On a phone each repo is a card:
name, "GitHub ↗", "N of M met", a segment bar, a "Missing: …" line, a "Not checked yet: …" line when there is one, and
"base … · checked …".

**With no repos** (a report that lists none) the count line is gone and the panel reads "No factory repos yet" / "Add a
repo to have the factory check it and start building there.", with "Add repo" above it as usual. Not drawn: it is the
couldn't-load panel's layout with these words and no button.

### Repos — normal

![Repos desktop](screenshots/repos--normal-desktop.png)
![Repos phone](screenshots/repos--normal-phone.png)

Five repos and six requirements: one meets them all, four miss something.

### Repos — new requirement not checked yet

![New requirement desktop](screenshots/repos--new-requirement-not-checked-yet-desktop.png)
![New requirement phone](screenshots/repos--new-requirement-not-checked-yet-phone.png)

The factory has added a seventh requirement, "Run script", and hasn't checked every repo against it yet. Its header
reads "New · not checked" while any repo hasn't been checked against it, and those repos' cells read –. A repo that misses it then shows Missing in
that column, so one look down the column shows who needs it. A requirement never stops a watched repo (decision 4).

### Repos — out of date

![Out of date desktop](screenshots/repos--out-of-date-desktop.png)
![Out of date phone](screenshots/repos--out-of-date-phone.png)

The factory's latest report is more than 3 minutes old. The orange banner reads "The factory machine hasn't reported for
14 min." / "These checks are from its last report. A repo you add waits until it reports again." The grid isn't dimmed,
and "Add repo" stays (decision 15).

### Repos — loading

![Loading desktop](screenshots/repos--loading-desktop.png)
![Loading phone](screenshots/repos--loading-phone.png)

Skeleton rows. No "Add repo" and no "Updated" age.

### Repos — couldn't load

![Couldn't load desktop](screenshots/repos--couldnt-load-desktop.png)
![Couldn't load phone](screenshots/repos--couldnt-load-phone.png)

"Couldn't load the repos" / "marge's server didn't answer. Nothing has changed in the factory itself." with "Try
again". No "Add repo". Also shown when the server takes more than 15 s, or when a refresh fails, as on `/factory`.

### Repos — not connected yet

![Not connected desktop](screenshots/repos--not-connected-yet-desktop.png)
![Not connected phone](screenshots/repos--not-connected-yet-phone.png)

No report has carried the requirement list yet (the factory side isn't live, decision 2). "Not connected yet" / "The
factory machine hasn't sent its first report. Repos and what each one is missing show here once it does." No "Add
repo".

### Repo detail

**Address:** `/factory/repos/<owner>/<name>` (signed in only). Matched case-insensitively.
**Reached by:** a row or card on Repos, "Open it" on the Add form, "Open repo" on an added check, or the address
directly.
**Left by:**

- "Open on GitHub ↗" opens the repo on GitHub in a new tab.
- A step's link ("Open collaborator settings ↗" and the like) opens that GitHub page in a new tab.
- "Repos" in the header (on a phone "← Repos") goes to `/factory/repos`; "Software Factory" to `/factory`.
- "Sign out" goes to `/`.

**What it shows.** The repo's short name with "N missing", "All met" or "Not checked yet", "Open on GitHub ↗", and "owner/name · base
develop · checked 5 min ago at 4f2a91c · Updated 12 s ago". Then "Missing · N of M": each missing requirement with its
kind, its description and the factory's reason. Then "Met · N of M", then "Not checked yet" when there is any. On
desktop a right column holds "Steps for you" (one numbered step per missing GitHub requirement, with its link) above
"Fix prompt" (only the missing in-repo requirements, with "Copy prompt"). On a phone both follow the missing list and
the prompt shows a preview with "Show the whole prompt" (decision 16; expanded state not drawn separately: tapping "Show the whole prompt" removes the preview cap and button so the full prompt renders inline, as on desktop).

### Repo detail — missing in-repo items

![Missing in-repo desktop](screenshots/repo-detail--missing-in-repo-items-desktop.png)
![Missing in-repo phone](screenshots/repo-detail--missing-in-repo-items-phone.png)

Three in-repo requirements missing: no steps, just the fix prompt. The prompt says it opens one pull request against
the repo's base branch that adds all three.

### Repo detail — needs a step from you

![Needs a step desktop](screenshots/repo-detail--needs-a-step-from-you-desktop.png)
![Needs a step phone](screenshots/repo-detail--needs-a-step-from-you-phone.png)

Push access (GitHub) and the QA section (in repo) missing. "Steps for you" has one step, "Give marge-watson write
access", with its link. The fix prompt covers only the QA section.

### Repo detail — prompt copied

![Prompt copied desktop](screenshots/repo-detail--prompt-copied-desktop.png)
![Prompt copied phone](screenshots/repo-detail--prompt-copied-phone.png)

After "Copy prompt" the button reads "Copied" in green for a few seconds, then goes back. If the clipboard refuses, the button keeps its normal outline and reads "Couldn't copy" for a few seconds instead (not drawn separately: same layout as the normal button with those words).

### Repo detail — all met

![All met desktop](screenshots/repo-detail--all-met-desktop.png)
![All met phone](screenshots/repo-detail--all-met-phone.png)

"Met · 6 of 6" and no right column.

### Repo detail — out of date

![Out of date desktop](screenshots/repo-detail--out-of-date-desktop.png)
![Out of date phone](screenshots/repo-detail--out-of-date-phone.png)

The banner reads "The factory machine hasn't reported for 14 min." / "These checks are from its last report." Nothing
is dimmed; the prompt can still be copied.

### Repo detail — loading

![Loading desktop](screenshots/repo-detail--loading-desktop.png)
![Loading phone](screenshots/repo-detail--loading-phone.png)

The name from the address and "Open on GitHub ↗" show at once; the rest is skeletons.

### Repo detail — not found

![Not found desktop](screenshots/repo-detail--not-found-desktop.png)
![Not found phone](screenshots/repo-detail--not-found-phone.png)

The latest report doesn't list this repo: "Not a factory repo" / "playola-radio/old-station-app isn't on the factory's
list. It may have been removed on the factory machine." with "Back to Repos". Before any report this page reads "Not
connected yet", as on Repos.

### Repo detail — couldn't load

![Couldn't load desktop](screenshots/repo-detail--couldnt-load-desktop.png)
![Couldn't load phone](screenshots/repo-detail--couldnt-load-phone.png)

"Couldn't load this repo" with "Try again".

### Add repo

**Address:** `/factory/repos/add` (signed in only); `/factory/repos/add?repo=owner/name` comes with the address filled
in.
**Reached by:** "Add repo" on Repos, "Check again" on a check that wasn't added, "Fix the address" on a check that
couldn't open the repo, "Add a repo" on a gone check, or the address directly.
**Left by:**

- "Check repo" sends the request and goes to its check page.
- A row in "Recent checks" opens that check's page.
- "Open it" (repo already watched) opens that repo's detail.
- "Repos" in the header (on a phone "← Repos") goes to `/factory/repos`.
- "Sign out" goes to `/`.

**What it shows.** "Add a repo", then the form: "GitHub repo" (a GitHub address or `owner/name`; the hint says the
factory uses `develop` if the repo has one, else its default branch), the checkbox "Greptile is installed on this
repo" with why it's asked, and "Check repo" with "Nothing is added unless it meets every requirement." Under the form
"Recent checks": the stored checks, newest first, each with its repo, its outcome ("Checking…", "Added", "Not added · 3
missing", "Couldn't open", "No answer") and its age, and "Checks are kept for 7 days." With no stored checks the section
isn't shown. On desktop a right column, "What the factory checks", lists every requirement with its kind and
description; on a phone it comes between the form and Recent checks.

### Add repo — empty

![Empty desktop](screenshots/add-repo--empty-desktop.png)
![Empty phone](screenshots/add-repo--empty-phone.png)

The field shows the placeholder `github.com/owner/name`; the checkbox is clear.

### Add repo — ready

![Ready desktop](screenshots/add-repo--ready-desktop.png)
![Ready phone](screenshots/add-repo--ready-phone.png)

An address typed in. This is also how `?repo=` arrives: the field filled, the checkbox clear.

### Add repo — sending

![Sending desktop](screenshots/add-repo--sending-desktop.png)
![Sending phone](screenshots/add-repo--sending-phone.png)

The button reads "Sending…" and can't be pressed again. If the server fails, the button comes back with "Couldn't
send. Try again." under it and the form keeps what was typed (not drawn).

### Add repo — bad address

![Bad address desktop](screenshots/add-repo--bad-address-desktop.png)
![Bad address phone](screenshots/add-repo--bad-address-phone.png)

The field is outlined red with "Use github.com/owner/name or owner/name." under it. Nothing is sent.

### Add repo — already a factory repo

![Already a factory repo desktop](screenshots/add-repo--already-a-factory-repo-desktop.png)
![Already a factory repo phone](screenshots/add-repo--already-a-factory-repo-phone.png)

"playola-radio/marge-web is already a factory repo." with "Open it" under the field. Nothing is sent.

### Add repo — not connected yet

![Not connected desktop](screenshots/add-repo--not-connected-yet-desktop.png)
![Not connected phone](screenshots/add-repo--not-connected-yet-phone.png)

No form: "Not connected yet" / "The factory machine hasn't sent its first report, so there's nothing to check a repo
with yet."

### Add repo — loading

![Loading desktop](screenshots/add-repo--loading-desktop.png)
![Loading phone](screenshots/add-repo--loading-phone.png)

The heading, then skeletons where the form and lists go.

### Add repo — couldn't load

![Couldn't load desktop](screenshots/add-repo--couldnt-load-desktop.png)
![Couldn't load phone](screenshots/add-repo--couldnt-load-phone.png)

"Couldn't load" with "Try again". No form.

### Check result

**Address:** `/factory/repos/checks/<id>` (signed in only).
**Reached by:** "Check repo" on the Add form, a row in "Recent checks", "Send again" on a check with no answer, or the
address directly.
**Left by:**

- "Open on GitHub ↗" opens the repo on GitHub in a new tab.
- "Check again" (not added) opens `/factory/repos/add?repo=owner/name`.
- "Fix the address" (couldn't open) opens `/factory/repos/add?repo=owner/name`.
- "Send again" (no answer) sends the same repo and checkbox again and goes to the new check's page.
- "Open repo" (added) opens the repo's detail; "Back to Repos" opens `/factory/repos`.
- "Add a repo" (gone) opens `/factory/repos/add`.
- "Repos" in the header (on a phone "← Repos") goes to `/factory/repos`.
- "Sign out" goes to `/`.

The page asks `GET /v1/factory/repo-checks/<id>` when it opens and every 5 s while the check is waiting and the tab is
visible, and stops once there is an answer (decision 18).

### Check result — checking

![Checking desktop](screenshots/check-result--checking-desktop.png)
![Checking phone](screenshots/check-result--checking-phone.png)

"Checking…" beside the name. "Checking playola-radio/quick-interview-editor…" / "Sent 20 s ago. The factory machine
picks it up on its next report, usually within a minute. This page updates by itself." Then "Checking 6 requirements",
each with – , its title, kind and description.

### Check result — checking, factory silent

![Factory silent desktop](screenshots/check-result--checking-factory-silent-desktop.png)
![Factory silent phone](screenshots/check-result--checking-factory-silent-phone.png)

Still waiting, and the factory's latest report is more than 3 minutes old. The orange banner reads "The factory machine
hasn't reported for 14 min." / "This check waits for its next report. If none comes within 15 min of sending, the
check stops and nothing is added."

### Check result — not added

![Not added desktop](screenshots/check-result--not-added-desktop.png)
![Not added phone](screenshots/check-result--not-added-phone.png)

"Not added: missing 3 of 6 requirements" / "Nothing changed on the factory machine. Fix what's below, then check
again." with "Check again". Below, the repo detail layout: missing with the factory's reasons, steps for you, the fix
prompt with "Copy prompt", then met. The line under the name gives the base branch the factory picked and the commit it
checked.

### Check result — added

![Added desktop](screenshots/check-result--added-desktop.png)
![Added phone](screenshots/check-result--added-phone.png)

"Added. The factory now builds in this repo." / "It meets all 6 requirements on main. It shows in Repos from now on."
with "Open repo" and "Back to Repos", then "Met · 6 of 6".

### Check result — couldn't open the repo

![Couldn't open desktop](screenshots/check-result--couldnt-open-the-repo-desktop.png)
![Couldn't open phone](screenshots/check-result--couldnt-open-the-repo-phone.png)

"Not added" beside the name as typed. "The factory couldn't open playola-radio/quick-interview-edtor" / "GitHub says
there's no such repo, or marge-watson can't see it. Check the address. If the repo is private, give marge-watson access
first." with "Fix the address". No "Open on GitHub", since the address may be wrong.

### Check result — no answer

![No answer desktop](screenshots/check-result--no-answer-desktop.png)
![No answer phone](screenshots/check-result--no-answer-phone.png)

15 minutes after sending with no answer: "No answer from the factory machine" / "It didn't report within 15 minutes of
you sending this, so the check stopped. Nothing has been added yet; this page updates if it answers later." with "Send
again". An answer that arrives later still replaces this (decision 21), since the page keeps asking while there is no
answer.

### Check result — gone

![Gone desktop](screenshots/check-result--gone-desktop.png)
![Gone phone](screenshots/check-result--gone-phone.png)

The check is older than 7 days, or its id is unknown: "This check is gone" / "Checks are kept for 7 days. Add the repo
again to check it now." with "Add a repo".

### Check result — loading

![Loading desktop](screenshots/check-result--loading-desktop.png)
![Loading phone](screenshots/check-result--loading-phone.png)

Skeletons under the header.

### Check result — couldn't load

![Couldn't load desktop](screenshots/check-result--couldnt-load-desktop.png)
![Couldn't load phone](screenshots/check-result--couldnt-load-phone.png)

"Couldn't load this check" with "Try again". As on `/factory`, a failed refresh also shows this, and the next
successful one replaces it.

### Factory overview — Repos link

![Overview with Repos desktop](screenshots/overview-with-repos--normal-desktop.png)
![Overview with Repos phone](screenshots/overview-with-repos--normal-phone.png)

`/factory` gets a "Repos" link beside "History" next to its heading, in every state of that page. On a phone both links
sit on their own row under the title (decision 19). Nothing else on `/factory` changes.

## Decisions

1. **One design: list and add together.** The repo list, the requirement grid and "Add repo" (checked, then rejected
   with the full list and a prompt, or accepted) ship as one slice. Chosen by the owner.
2. **Two repos, built separately (as in 002).** This folder covers marge-web: the page and the server. The factory
   side is specced and built in the factory repo. Until it ships, the page reads "Not connected yet". Chosen by the
   owner.
3. **The factory owns the requirement list and runs every check; marge displays** (as 002 decision 4). Each push
   carries the requirement list (id, title, description, who fixes it) and each watched repo's results. Adding a
   requirement is a factory change; marge shows the new column on the next push. Chosen by the owner.
4. **A requirement added later flags repos; it never stops them.** A watched repo that fails a requirement is shown
   with what is missing and its prompt, and the factory keeps building it. Chosen by the owner.
5. **One combined prompt per repo.** It covers everything the repo is missing that a PR in that repo can fix, to be
   pasted once into an agent session in that repo and finished in one PR. Chosen by the owner.
6. **Two kinds of requirement.** `repo` requirements are files on the base branch and go into the prompt. `github`
   requirements are settings only a person can change (marge-watson's access, Greptile) and are shown as steps for
   the owner, never put in the prompt.
7. **Greptile is attested on Add.** The Add form has a checkbox "Greptile is installed on this repo". The factory
   records it and counts the requirement met; it also passes by itself once Greptile has commented on any PR in the
   repo. Chosen by the owner.
8. **The launch requirement list** (the factory's to keep; listed here so the drawings use real data):
   1. `marge_watson_push` (github): marge-watson can push to the repo.
   2. `greptile` (github): Greptile reviews the repo's pull requests.
   3. `agent_instructions` (repo): `CLAUDE.md` or `AGENTS.md` at the root of the base branch.
   4. `qa_section` (repo): a `## QA` section in that file saying how to run the tests and lint and how to record
      proof that a change works.
   5. `demo_environment` (repo): `factory/DEMO.md`, describing a one-command safe bring-up the agents record against.
   6. `design_canvas` (repo): a `design/*.pen` canvas.

   Left off: the base branch (always exists), `factory/ready/` and `factory/done/` (the first design PR creates them),
   `changelog.d/` (house style the factory does not depend on). Owner asked for a recommendation; this is it.
9. **No base-branch input.** The factory picks `develop` when the repo has one, else the repo's default branch, and the
   page shows what it picked.
10. **Transport: answers to the factory's existing push.** Marge keeps pending add requests; the factory's
    `POST /v1/factory/sync` gets them back in its answer (`200` with requests, `204` when there are none), checks
    them, and reports each verdict on its next push. Typical wait from Add to verdict: under a minute.
11. **`watch.json` on the Mac stays the list of watched repos.** On accept the factory clones the repo and adds it;
    marge never holds the list of record.
12. **Layout: a grid with repos as rows and requirements as columns** (direction A of three; the owner chose it over a
    grid with requirements as rows, and one card per repo). Spotting which repos miss a newly added requirement is a
    single column scan. Each cell reads Met (green check), Missing (sun ×) or Not checked yet (–). Each row ends with
    "N missing" or "All met" and opens the repo's detail. On a phone, each repo is a card showing "N of M met", a
    segment bar, and lines naming what is missing and what is not checked yet.
13. **Every repo links to GitHub.** A labeled "GitHub ↗" button beside the repo's name, on every row and phone
    card, opens `github.com/<owner>/<name>` in a new tab without opening the row's detail.
14. **Every screen is drawn for desktop (1440) and phone (390).**
15. **Add repo is hidden while the page is loading, can't load, or isn't connected yet.** In those states an add
    request could not be answered. When the page is out of date, Add stays: the request waits for the factory's next
    report and expires after 15 minutes.
16. **Repo detail: missing first, then met.** Each requirement shows its kind, its description, and for a missing one
    the factory's reason. On desktop, a right column holds "Steps for you" (one numbered step per missing `github`
    requirement, with a link to the GitHub settings page) above the fix prompt (only the missing `repo` requirements).
    On a phone, both follow the missing list, and the prompt shows a preview with "Show the whole prompt". After
    Copy prompt, the button reads "Copied" for a few seconds ("Couldn't copy" if the browser refuses). With everything met there is no right column. A repo
    the factory doesn't watch reads "Not a factory repo" with a way back to Repos.
17. **Add repo is a form page, `/factory/repos/add`.** It takes a GitHub address or `owner/name` and the Greptile
    checkbox. It accepts `?repo=owner/name` to come prefilled, which "Check again" and "Fix the address" use. Marge
    catches a malformed address and a repo that is already watched inline, before anything is sent. A "Recent checks"
    list (the last 20, kept 7 days) links to each check. On desktop a right column lists what the factory checks.
18. **Each add request gets its own page, `/factory/repos/checks/<id>`.** It polls every 5 s until the factory answers.
    While waiting it lists every requirement as not yet checked. If the factory hasn't reported for a while, the orange
    out-of-date banner says the check waits for the next report. A request with no answer 15 minutes after it was sent
    stops and reads "No answer from the factory machine" with "Send again". "Not added" uses the repo detail layout:
    missing with reasons, steps for you, the fix prompt, then met, plus "Check again". "Added" offers "Open repo" and
    "Back to Repos". A repo the factory can't open (wrong name or no access) reads so, with "Fix the address". A check
    older than 7 days reads "This check is gone".
19. **`/factory` links to Repos.** A "Repos" link sits beside "History" next to the `/factory` heading, in every state
    of that page. On a phone both links sit on their own row under the title. 006 is built after 005, which adds
    "History".
20. **Many requirements: shrink, wrap, then scroll.** Requirement columns shrink to a 64 px minimum and their headers
    wrap to two lines; past that the grid scrolls sideways with the repo column pinned. Chosen by the owner.
21. **One waiting check per repo, and late answers still land.** Sending a repo that already has a check waiting opens
    that check instead of sending a second. An answer that arrives after "No answer" still replaces it; the first
    answer for a check stands.
22. **A repo with nothing missing but something not checked yet reads "Not checked yet".** Its row (and its detail's
    chip) ends in a grey "Not checked yet" instead of "All met"; the count line counts it as neither "All met" nor
    "Missing something". A repo the factory hasn't checked at all reads "base develop · not checked yet" in place of
    "checked … ago". Chosen by the owner while planning.

### Audit (step 6)

Checked against `main` @ `e2076d2`.

1. **Consistency.** Same header, crumbs, heading, panels, out-of-date banner (more than 3 minutes, as in 002),
   skeletons, "Try again" and age wording as `/factory` (`FactoryPage.tsx`, `FactoryOverview.tsx`, `styles.css`).
   Polling follows `useFactorySnapshot`: every 30 s while the tab is visible, a 401 clears the session and returns to
   the page after sign-in, and a failed refresh shows the couldn't-load state. New addresses sit under `/factory`. The
   three new endpoints sit under `/v1/factory` beside `snapshot`, with the same sign-in, `{ "error": … }` answers and
   `serverNow`; the factory's additions ride the existing push rather than a new route.
2. **Completeness.** A repo can be added; removing one, or changing its base, is out of scope (done on the factory
   machine). Every add request ends somewhere: added, not added, couldn't open, no answer, or gone. No dead ends: every
   ending has a next step (Open repo, Check again, Fix the address, Send again, Add a repo), and every state keeps the
   header links. Loading, couldn't load, not connected, out of date, empty and expired session are covered on each page.
3. **Fewer inputs.** Two: the address and the Greptile checkbox. The base branch isn't asked (decision 9). "Check
   again" and "Fix the address" come prefilled through `?repo=`. A typo or an already-watched repo is caught before
   anything is sent.
4. **One source of truth.** The requirement list and the watched repos are the factory's (`watch.json` and its
   catalog); marge stores only the latest push. A check's outcome, "missing" count and expiry are worked out on read,
   never stored.
5. **Fewest fields.** No table and no migration; one new `kv_store` row (ModelChanges.md). What will hurt later: check
   history per repo would need a table, and a concurrent-write race on the request row can lose one request (a known
   limit at a handful a month).
6. **Copy and density.** Drawn at 5 repos and 6–7 requirements; the realistic top is about 12 repos and 15
   requirements, handled by decision 20. Prompts up to 4 KB show in full on desktop and as a preview on a phone. Copy is
   functional and matches `/factory` where the state is the same.

## Done when

- [ ] On `/factory`, a "Repos" link beside the heading opens `/factory/repos`, in every state of that page.
- [ ] Repos lists every repo the factory watches, in the factory's order, with one column per requirement showing Met, Missing or Not checked yet, and "N missing", "All met" or "Not checked yet" (decision 22) at the end of each row, as drawn on desktop and phone.
- [ ] Every repo row and card has a "GitHub ↗" button that opens the repo on GitHub in a new tab without opening its detail.
- [ ] When the factory adds a requirement, Repos shows a new column the next time it reports, and every repo shows Not checked yet in it until the factory has checked that repo.
- [ ] With 15 requirements the grid's columns shrink and their headers wrap, and with more the grid scrolls sideways with the repo names staying put.
- [ ] Clicking a repo opens its detail: what's missing with the factory's reason, then what's met.
- [ ] A repo missing a GitHub requirement shows a numbered step with a link to the right GitHub page; a repo missing an in-repo requirement shows one fix prompt covering only those.
- [ ] "Copy prompt" copies the whole prompt, and the button reads "Copied" for a few seconds.
- [ ] A repo the factory doesn't watch shows "Not a factory repo" with a way back to Repos.
- [ ] "Add repo" opens a form that takes a GitHub address or owner/name and the Greptile checkbox.
- [ ] A malformed address shows "Use github.com/owner/name or owner/name." and nothing is sent; a repo already watched shows that it is, with "Open it".
- [ ] "Check repo" opens the check's page, which lists every requirement as not yet checked and updates by itself until the factory answers.
- [ ] Sending a repo that already has a check waiting opens that check rather than starting another.
- [ ] A repo that misses something shows "Not added" with everything missing, the steps, the fix prompt and "Check again", which opens the form filled in with that repo.
- [ ] A repo that meets everything shows "Added", and appears on Repos after the factory's next report.
- [ ] A repo the factory can't open shows so, with "Fix the address", which opens the form filled in with what was typed.
- [ ] A check with no answer after 15 minutes shows "No answer from the factory machine" with "Send again"; an answer that comes later still shows.
- [ ] The form lists the last 20 checks from the past 7 days, each opening its page; an older check's address shows "This check is gone".
- [ ] Repos and a repo's detail show the orange banner when the factory hasn't reported for more than 3 minutes (nothing dimmed), "Not connected yet" before the factory has sent its requirement list (with "Add repo" hidden), and their loading and couldn't-load states with a working "Try again"; opening either signed out goes to sign-in and comes back.
- [ ] The Add form and a check's page do the same: the banner on a waiting check, "Not connected yet" on the form, loading and couldn't-load with a working "Try again", and sign-in and back when signed out or the session has expired.
- [ ] The factory's push is accepted with or without the new requirement list, repos and answers, and an answer to an add request is stored even when it arrives late.
- [ ] The factory's push gets back every add request still waiting, oldest first, and nothing once none are.
