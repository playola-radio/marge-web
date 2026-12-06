# 005 — Factory history

**Repo:** `marge-web` (client `client/`, server `server/`). Base branch: `main` (repo default; no `develop`).
**Built on:** `main` @ `4489caa` (designs 001–004 built and merged). **Factory read at:** `~/playola/factory` `main` @
`15dfdb1`. No factory change is needed.

## Who and why

**Who:** Brian and the few allowlisted Playola operators from design 001, on a phone or a desktop.

**Intent:** Let a signed-in user see the builds the factory has already run, open any one of them, and reach its pull
requests on GitHub. Today `/factory` forgets a finished build after 24 hours, and the history marge has kept since
design 002 is shown nowhere.

**Out of scope:**

- What's inside a build's reports: review-gate findings, review rounds, what each reviewer said, videos and
  screenshots.
- Builds from before marge started keeping history (design 002), and builds the factory refused for space before they
  started (decision 4).
- Pull request titles, sizes or current GitHub state. Marge shows only what the factory recorded; it never asks GitHub.
- Actions on a build, search, filters and paging.
- Any change to what the factory sends.

**Realistic sizes:**

- History: up to 100 ended builds, plus the builds in flight (≤ 8 today, the server accepts up to 50). In production
  on 2026-11-30 it would list about 8 builds.
- Pull requests per build: 1 to 5 today, rarely up to 8.
- Timeline: 1 to 55 events per build today; a few hundred for a long one.

## Screens

Canvas: `design/marge.pen`, zones "005 — Factory history" for History, the build page and the `/factory` changes. Every
state is drawn at desktop (1440 wide) and phone (390 wide), except where noted. All screens keep the 001 header (email,
Sign out).

### History

**Address:** `/factory/history` (signed in only, as in 001).
**Reached by:** the "History" link beside the `/factory` heading, the "History" crumb on a build page, "All builds" on
"No such build", or the address directly.
**Left by:**

- A row opens that build's page.
- A pull request pill with a ↗ opens that pull request on GitHub in a new tab.
- "Software Factory" in the header goes to `/factory`; "← marge" goes to `/home`. On a phone the header's "← Factory"
  goes to `/factory`.
- "Sign out" goes to `/`.

**What it lists.** Two groups. **In flight** is on top, in `/factory`'s order: the factory's status order, and within a
status the build that has gone longest without news first. **Ended** is below, newest start first, with Done and
Abandoned mixed by date. A group with no builds has no heading.

**What a row shows:**

- A status chip. In flight: the factory's own label and colour for that status. Ended: "Done" (soft green), "Abandoned"
  (soft orange) or "No outcome" (grey). Chips never move and never add hours.
- The design's number and name, and the repo's short name.
- One pill per pull request the build has recorded, in order. With a stored link: "#1172 ↗". Without one: "PR 1".
  Green is merged, blue is opened, red is closed, grey is never opened. Screen readers get the outcome in words. A
  build with no pull requests recorded shows "—".
- When it started.
- How long it took: from its first recorded event to its last. In-flight rows add "so far".

**Rows behave like `/factory` rows.** Clicking anywhere on the row opens the build, except on a pill with a ↗. Hovering
or focusing a row brightens it and underlines the title. On a phone each row is a card.

### History — builds

![Builds desktop](screenshots/history--builds-desktop.png)
![Builds mobile](screenshots/history--builds-mobile.png)

Both groups. The subtitle reads "Builds the factory has reported".

### History — 100 builds

![100 builds desktop](screenshots/history--100-builds-desktop.png)
![100 builds, end of the list, mobile](screenshots/history--100-builds-end-mobile.png)

More than 100 builds have ended. The newest 100 are listed, with "Showing the 100 most recent ended builds." under
them. Builds in flight don't count towards the 100 and never drop off. The phone drawing is the last six cards and the
note; the top of that list looks like "History — builds".

### History — out of date

![Out of date desktop](screenshots/history--out-of-date-desktop.png)
![Out of date mobile](screenshots/history--out-of-date-mobile.png)

The factory's latest report reached marge more than 3 minutes before the page loaded. `/factory`'s banner sits under
the subtitle, with the same words. The list is not dimmed.

### History — no builds

![No builds desktop](screenshots/history--no-builds-desktop.png)
![No builds mobile](screenshots/history--no-builds-mobile.png)

Nothing to list: "No builds recorded" / "A build appears here once the factory reports it." This is also what a new
marge with no report at all shows.

### History — loading

![Loading desktop](screenshots/history--loading-desktop.png)
![Loading mobile](screenshots/history--loading-mobile.png)

Shown until the first answer.

### History — couldn't load

![Couldn't load desktop](screenshots/history--error-desktop.png)
![Couldn't load mobile](screenshots/history--error-mobile.png)

"Couldn't load the history" / "marge's server didn't answer. Nothing has changed in the factory itself." / "Try again",
which asks again.

### Build page

**Address:** `/factory/builds/<run>`, where `<run>` is the id of one attempt at a design (signed in only). A design
built twice has two pages.
**Reached by:** a row on `/factory` or History, or the address directly. A build that History doesn't list (decisions 4
and 5) still opens by its address.
**Left by:**

- "#1178 on GitHub ↗" opens that pull request on GitHub in a new tab. "Find on GitHub ↗" opens a GitHub search in a
  new tab.
- Header: "History" goes to `/factory/history`, "Software Factory" to `/factory`, "← marge" to `/home`. On a phone
  "← History" goes to `/factory/history`.
- "All builds" on "No such build" goes to `/factory/history`.
- "Sign out" goes to `/`.

**What it shows:**

- The design's number and name, a status chip (the same one as on History), the repo's full name, when it started, and
  "Took 22 h 48 min" or "14 h 8 min so far".
- While the build is in flight, the factory's one-line reason, as on `/factory`.
- **Pull requests**, in order, each with its outcome: Merged, Closed, Opened or Not opened. A stored link reads
  "#1178 on GitHub ↗". A pull request that was opened but has no stored link reads "Find on GitHub ↗", with "No link
  stored · searches branch across attempts" under it: it searches GitHub by branch name, so it may also turn up pull
  requests from other attempts at the same design. If marge can't build that search safely, the note reads "No link
  stored" and there is no link. "Not opened" has neither. With no pull requests: "No pull requests recorded."
- **Timeline**, newest first, grouped by day: the time, "PR 2" or "Build", and the event in the factory's own words.
  Every event is listed; repeats are not folded together.

Not drawn separately, same layout: a "Closed" pull request, a "No outcome" build, "No pull requests recorded.".

### Build page — needs you

![Needs you desktop](screenshots/build--needs-you-desktop.png)
![Needs you mobile](screenshots/build--needs-you-mobile.png)

A real build at real length: 55 events. In flight, so it has the factory's reason and "so far".

### Build page — stopped

![Stopped desktop](screenshots/build--stopped-desktop.png)
![Stopped mobile](screenshots/build--stopped-mobile.png)

A build the factory paused partway because the machine was short of space. The refusals are in its timeline.

### Build page — done

![Done desktop](screenshots/build--done-desktop.png)
![Done mobile](screenshots/build--done-mobile.png)

### Build page — abandoned

![Abandoned desktop](screenshots/build--abandoned-desktop.png)
![Abandoned mobile](screenshots/build--abandoned-mobile.png)

Includes a merged pull request with no stored link and one that was never opened.

### Build page — out of date

![Out of date desktop](screenshots/build--out-of-date-desktop.png)
![Out of date mobile](screenshots/build--out-of-date-mobile.png)

The build is in flight and the factory's latest report reached marge more than 3 minutes before the page loaded.
`/factory`'s banner sits above the title. Nothing is dimmed. A build that has ended shows no banner.

### Build page — loading

![Loading desktop](screenshots/build--loading-desktop.png)
![Loading mobile](screenshots/build--loading-mobile.png)

Until the answer arrives the header's crumbs stop at "History".

### Build page — no such build

![No such build desktop](screenshots/build--not-found-desktop.png)
![No such build mobile](screenshots/build--not-found-mobile.png)

The address isn't a build marge has any events for: "No such build" / "The factory hasn't reported a build at this
address." / "All builds". A build that has just appeared on `/factory` can show this for a few seconds, until its first
events arrive (decision 5).

### Build page — couldn't load

![Couldn't load desktop](screenshots/build--error-desktop.png)
![Couldn't load mobile](screenshots/build--error-mobile.png)

"Couldn't load this build" / "marge's server didn't answer. Nothing has changed in the factory itself." / "Try again",
which asks again.

### `/factory` changes

**Address, reached by, left by:** as in 002, plus two ways out: a "History" link beside the heading, in every state, and
each row, which opens that build's page. Everything else on `/factory` stays as built.

- **Rows.** The whole row opens the build's page. Hovering or focusing it brightens the row and underlines the title.
  "Open PR #N" stays a separate button and still opens marge's own PR reviewer. The button has no ↗ in these drawings,
  because the live one has none.
- **The "Updated" time on a phone** never overlaps "History": a long time wraps, and on a phone 380 wide or narrower
  it moves to the counts' row.
- **"Done 22"** in the footer stays plain text.

### Overview — normal

![Normal desktop](screenshots/overview--normal-desktop.png)
![Normal mobile](screenshots/overview--normal-mobile.png)

### Overview — row hovered

![Row hovered desktop](screenshots/overview--row-hovered-desktop.png)

The second row is hovered. A row focused from the keyboard looks the same, plus the browser's focus ring. Desktop only:
a phone has no hover.

### Overview — busy

![Busy desktop](screenshots/overview--busy-desktop.png)
![Busy mobile](screenshots/overview--busy-mobile.png)

### Overview — out of date

![Out of date desktop](screenshots/overview--out-of-date-desktop.png)
![Out of date mobile](screenshots/overview--out-of-date-mobile.png)

### Overview — nothing in flight

![Nothing in flight desktop](screenshots/overview--nothing-in-flight-desktop.png)
![Nothing in flight mobile](screenshots/overview--nothing-in-flight-mobile.png)

### Overview — loading

![Loading desktop](screenshots/overview--loading-desktop.png)
![Loading mobile](screenshots/overview--loading-mobile.png)

### Overview — couldn't load

![Couldn't load desktop](screenshots/overview--error-desktop.png)
![Couldn't load mobile](screenshots/overview--error-mobile.png)

### Overview — not connected yet

![Not connected desktop](screenshots/overview--not-connected-desktop.png)
![Not connected mobile](screenshots/overview--not-connected-mobile.png)

## Decisions

1. **A History page and a page per build.** History lists attempts, not designs: a design abandoned and built again has
   two rows and two pages.
2. **Two groups: In flight on top, Ended below.** The owner wanted anything that needs attention above what is done.
   Ended builds stay in date order whatever their outcome.
3. **Only recorded facts decide an outcome.** A build is Done if it has "design finished", else Abandoned if it has
   "design abandoned", else whatever status the factory's latest report gives it, else "No outcome". A pull request is
   Merged, else Closed, else Opened if it has "pr merged", "pr closed" or "pr opened", else Not opened. Nothing is
   worked out from the order of events or from events being missing. A build the latest report calls done stays "No
   outcome" until its "design finished" event arrives, normally seconds later.
4. **Builds refused for space before they started are left out of History** (owner's choice). They have no pull
   requests and nothing to open, and the factory retries every 30 minutes, so one stuck design adds about 40 a day and
   would push real builds out of the 100. Precisely: an ended build whose every event is "build refused for space" is
   not listed. A build refused partway is listed, with the refusals in its timeline. Its page still opens by address,
   showing "No outcome" and its events. **Known cost:** a design that keeps being refused before it starts shows
   neither here nor on `/factory`.
5. **A build needs at least one recorded event** (owner's choice). Until then it isn't on History and its page says "No
   such build". The factory records an event before a build can appear, so this lasts only while a backlog is being
   sent. The alternative was a "No events yet" screen for those few seconds.
6. **At most 100 ended builds, no paging.** In-flight builds are never counted or cut. Older builds still open by
   address.
7. **Links come only from what the factory recorded** (owner's choice). A link is used only if it is exactly a
   `https://github.com/<owner>/<repo>/pull/<n>` address; anything else is treated as not stored. Pull request titles
   would need a factory change or calls to GitHub, so there are none. Design names come from the folder name, as on
   `/factory` ("Pr reviewer read").
8. **"Find on GitHub" appears only on the build page**, where there is room for its warning. On History three attempts
   at one design would show the same search three times, looking like three confirmed links.
9. **Pull request links go to GitHub; `/factory`'s "Open PR" button keeps opening marge's PR reviewer.** The owner asked
   for links to the pull requests; a merged or closed one is most useful on GitHub.
10. **The History link sits beside the `/factory` heading** (owner's choice). Linking "Done 22" was drawn first and
    dropped: that number counts every finished design in every repo, so it promises far more than History has, and the
    footer is missing while loading, when loading fails and before the factory has connected.
11. **Both new pages load once.** They don't refresh themselves; `/factory` is the live view. Reloading the page fetches
    again.
12. **The out-of-date banner, without dimming.** History shows it whenever the factory has been silent for over 3
    minutes; a build page only while that build is in flight, because an ended build can't have moved on. Most of what
    these pages show can't go stale, so they aren't dimmed.
13. **Times are the browser's local time, without a year.** "Took" ends at the last recorded event, never at "now", so a
    silent factory doesn't inflate it.
14. **The timeline uses the factory's own words**, with a capital first letter and "PR" in capitals. There is no list
    of labels to keep in step with the factory, so an event type added later appears by itself. Events with the same
    time are put in the order a build goes through (claimed, started, gate, opened, reviewed, merged, finished), because
    the factory writes several in the same millisecond and their ids are random.
15. **A session that has expired** goes to sign-in and comes back to the page that was open.
16. **What this changes in design 002.** 002's decision 4 ("Marge never works a status out from events") still holds
    for `/factory` and for every in-flight build; History works out only the recorded outcomes of decision 3. 002's
    decision 1 ("The only control on a row is the 'Open PR' link") and decision 20 (the history is kept but not shown)
    no longer hold. 002's contract says marge doesn't read inside a report; it now reads one value, the pull request's
    address (its number is the last part of that address).

### Stored data

No stored field, table, index or migration changes, so there is no `ModelChanges.md`. Considered and left out:

- **A `factory_runs` table** (status, started, ended): all of it comes from the events.
- **The pull request's link as a column:** already in the stored reports, and its number is in the link.
- **An index on `factory_events.run_id`:** both reads are small (hundreds of events today, tens of thousands in years),
  and the History read goes over every event anyway.
- **Design title and pull request titles:** not sent by the factory (decision 7).

### Audit (step 6)

Checked against `main` @ `4489caa`.

1. **Consistency.** Same header, heading, chips, panels, banner, skeletons, retry button and `formatAge` wording as
   `/factory` (`FactoryPage.tsx`, `FactoryOverview.tsx`, `styles.css`). New addresses sit under `/factory`, and
   `safeRedirectTo` already accepts them. The two reads sit under `/v1/factory` beside `snapshot`, with the same
   sign-in, the same `{ "error": … }` answers and the same `serverNow`. In-flight order matches `sortBuilds`. The drawn
   "Open PR" button and the "not connected" screens were corrected to match the live page.
2. **Completeness.** Read-only: nothing is created. Loading, empty, couldn't load, no such build, out of date, expired
   session and over-100 are covered. No dead ends: every state has the header links, and "No such build" has "All
   builds". Every row on `/factory` (including Done ones) has a page. A nested link inside a row link is avoided: the
   title is the link and covers the row, and buttons and pills sit above it.
3. **Fewer inputs.** None: no search, filter or form.
4. **One source of truth.** Outcomes, links and durations are worked out from the stored events at read time. The live
   status, label, colour and reason come from the stored latest report. The server sorts and groups; the page only
   draws.
5. **Fewest fields.** Nothing stored. Each answer carries only what the page draws. What will hurt later: showing
   report contents will need its own endpoint, because neither read sends report bodies; and paging past 100 would need
   a cursor.
6. **Copy and density.** Drawn at 100 ended builds, 8 in flight, 5 pull requests and 55 events. Pills wrap. Long titles
   wrap. Screen copy is functional, and its wording matches `/factory` where the state is the same.

## Done when

- [ ] On `/factory`, a "History" link beside the heading opens `/factory/history`. It is there in every state, including loading, couldn't load and not connected; "Done 22" in the footer is not a link.
- [ ] On `/factory`, clicking anywhere on a row opens that build's page, and "Open PR #N" still opens marge's PR reviewer. Hovering a row, or reaching it with the keyboard, brightens it and underlines its title.
- [ ] History lists builds in flight on top in `/factory`'s order, and ended builds below, newest start first. A group with no builds has no heading.
- [ ] Each History row shows its status, design, repo, pull requests, start and how long it took ("so far" while in flight), as drawn on desktop and phone.
- [ ] On History, a pill with a ↗ opens that pull request on GitHub in a new tab, and clicking anywhere else on the row opens the build's page.
- [ ] Pills are green for merged, blue for opened, red for closed and grey for never opened, and a screen reader hears the outcome.
- [ ] An ended build whose only events are "build refused for space" is not on History, and its address still opens its page. A build refused partway is on History.
- [ ] With more than 100 ended builds, History lists the newest 100 and says so, still lists every build in flight, and an older build's address still opens its page.
- [ ] The build page shows the design, status, repo, start and how long it took. While the build is in flight it also shows the factory's reason.
- [ ] The build page lists each pull request with its outcome and, where a link is stored, "#N on GitHub ↗", which opens it in a new tab.
- [ ] A pull request that was opened but has no stored link shows "Find on GitHub ↗", which opens a GitHub search for its branch, and the note that it searches across attempts. One that was never opened shows "Not opened" and no link.
- [ ] The build page's timeline lists every event, newest first, grouped by day, in the factory's own words.
- [ ] When the factory has been silent for over 3 minutes, History and the page of a build in flight show the out-of-date banner, and nothing on them is dimmed.
- [ ] Both pages show their loading and couldn't-load states, and "Try again" loads the page once the server answers. History with nothing to list says "No builds recorded".
- [ ] An address that isn't a known build shows "No such build", and "All builds" opens History.
- [ ] Opening either address signed out goes to sign-in and comes back to it. An expired session does the same.
- [ ] A stored link that isn't a GitHub pull request address is never shown as a link.
