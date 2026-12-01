# 005-factory-history — Implementation plan

The design files beside this plan are the truth; this plan only says how to build them.

The work is two PRs: first the two reads on the server, then everything on the page. The store (`FactoryHistory`) gains two methods that only fetch events, each with its report's pull request address. One new pure module, `factoryRuns`, works everything else out from those events (title, outcome, pull requests, links, order, live status) and is shared by both reads and both stores, so each rule in `ApiContract.md` "How a build is described" exists once. The page draws what the server sends: no sorting, grouping or outcome rules in the client. `/factory` keeps its own polling hook; the two new pages share a load-once hook.

Decisions made while planning: two PRs (server, then page); History loads every event of the builds it lists (at most 150 builds, about 55 events each) instead of summing them in SQL, because that keeps one set of rules for both reads and both stores; no migration, index, environment variable or dependency; no outside service is called, so no demo stand-in is needed, but the sample data grows so the demo shows History (PR 2). Base branch: `main` (marge-web has no `develop`; `main` is the deployable trunk). Each PR is a safe deploy on its own: PR 1's reads are called by nothing until PR 2. The repo has no changelog and no CLAUDE.md; run `npm run lint`, `npm run build` and `npm test` in each changed package (`server/`, `client/`) before committing, one test run at a time.

| PR | Title | Depends on | Hard |
|---|---|---|---|
| 1 | chore: let the server read back the builds the factory has already reported | — | no |
| 2 | feature: see past factory builds and open each one's pull requests | 1 | no |

## PR 1 — chore: let the server read back the builds the factory has already reported

Marge's server answers two new signed-in reads: every build in flight plus the newest 100 ended ones, and one build with its timeline. Nothing on the page calls them yet, and nothing the factory sends or marge stores changes.

**Changes**

- `server/src/lib/factoryHistory/factoryHistory.lib.ts` (exported from its `index.ts`): add `RunEvent = { id, runId, at, repo, design, type: string; pr: number | null; pullRequestUrl: string | null }` and two methods on `FactoryHistory`: `listRunEvents({ inFlightIds: string[], endedLimit: number }): Promise<RunEvent[]>` and `getRunEvents(runId: string): Promise<RunEvent[]>`. Both return events in any order, with `at` as `new Date(at).toISOString()`. `pullRequestUrl` is the stored `body.pullRequest.url` only when the event's type is `pr opened`, `pr merged` or `pr closed` and its artifact's kind is `pr_report`; otherwise `null`.
- `PostgresFactoryHistory.listRunEvents`: one query, `QueryTypes.SELECT`, bound with `{ inFlightIds, endedLimit }` (Sequelize passes the array through; this exact text was run while planning): `WITH runs AS (SELECT run_id, MIN(at) AS started_at, BOOL_OR(type <> 'build refused for space') AS has_other, run_id = ANY($inFlightIds::uuid[]) AND NOT BOOL_OR(type IN ('design finished', 'design abandoned')) AS in_flight FROM factory_events GROUP BY run_id), selected AS (SELECT run_id FROM runs WHERE in_flight UNION ALL (SELECT run_id FROM runs WHERE NOT in_flight AND has_other ORDER BY started_at DESC, run_id DESC LIMIT $endedLimit)) SELECT e.id, e.run_id AS "runId", e.at, e.repo, e.design, e.pr, e.type, CASE WHEN jsonb_typeof(a.body #> '{pullRequest,url}') = 'string' THEN a.body #>> '{pullRequest,url}' END AS "pullRequestUrl" FROM factory_events e LEFT JOIN factory_artifacts a ON a.id = e.artifact_id AND a.kind = 'pr_report' AND e.type IN ('pr opened', 'pr merged', 'pr closed') JOIN selected USING (run_id)`.
- `PostgresFactoryHistory.getRunEvents`: the same final `SELECT … FROM … LEFT JOIN …`, kept in one shared constant, followed by `WHERE e.run_id = $runId` instead of `JOIN selected USING (run_id)`. The refusal-only filter never applies here.
- `MemoryFactoryHistory`: the same two methods over its `events` and `artifacts` maps, with the same selection (in flight means listed in `inFlightIds` with no finished or abandoned event; other runs need an event that isn't `build refused for space`; newest start first, then `runId` descending; `endedLimit`). Starts are compared as `Date.parse(at)`, never as text, because a stored `at` may or may not have fractions of a second. `pullRequestUrl` is `null` unless it is a string.
- New `server/src/lib/factoryRuns/factoryRuns.lib.ts` with `index.ts`, pure functions and the response types of `ApiContract.md`: `sortRunEvents(events)` (oldest first; the same-time order of the contract, compared only when both `at` are equal, then `id`), `parseBuildTitle(design)`, `parsePullRequestUrl(raw)` (`{ number, url }` or `null`, the contract's exact shape, owner and name refused when `.` or `..` by the same segment check as the search address, and `number` must be a safe integer), `githubPrSearchUrl(repo, design, position)` (`new URL("https://github.com/<owner>/<name>/pulls")` with `searchParams.set("q", "is:pr head:factory/<design>/pr-<position>")`; `null` unless every segment is safe), `inFlightStatuses(stored)` and `describeRun(events, live)`.
- `inFlightStatuses(stored)` takes the parsed stored row (or `null`) and returns a `Map` from `runId` to `{ label, role, reason }`, holding only builds whose status role isn't `complete`, inserted in the list's order: position of the status in `catalog.statuses`, then `Date.parse(lastEventAt)`, then `repo`, then `designNumber`, comparing text with `<` and `>` as `sortBuilds` in `client/src/utils/factoryOverview.ts` does. The map's order is the in-flight order of the answer.
- `describeRun(events, live)` takes one run's events and that run's map entry (or `null`) and returns `{ runId, repo, title, outcome, live, startedAt, lastEventAt, prs }` as the contract says, with `live` forced to `null` when `outcome` isn't. `repo` and `design` come from the first event after `sortRunEvents`. Each `prs` entry carries `searchUrl`; the list handler drops it and drops `reason` from `live`, so both reads use this one function.
- `server/src/api/factory/factory.api.ts`: add `listBuilds(deps)` and `getBuild(deps)`, with one private helper that reads and parses `FACTORY_SNAPSHOT_KEY` (returns `null` when there is no row) shared with `snapshot(deps)`, whose answer stays byte for byte the same. Both send `snapshotReceivedAt` (the row's `receivedAt`, or `null`) and `serverNow`, and pass failures to `next(err)` (the app already answers `500 internal_error`).
- `listBuilds`: call `listRunEvents` with the map's keys and `endedLimit: 101`, group the events by run, describe each, put those with `live` in `inFlight` (map order) and the rest in `ended` (`startedAt` descending, then `runId` descending), set `truncated` when there are more than 100 ended, and send the first 100.
- `getBuild`: `400 invalid_run_id` when `:runId` fails `isUuid` (before any read), `404 not_found` when `getRunEvents` returns nothing, else `{ build, events, snapshotReceivedAt, serverNow }` with `events` as `{ id, at, pr, type }`, newest first (`sortRunEvents` reversed).
- `server/src/api/factory/index.ts`: `router.get("/builds", authenticate, listBuilds(deps))` and `router.get("/builds/:runId", authenticate, getBuild(deps))` in `factoryRouter`.

**Tests**

- `factoryHistory.lib.test.ts`, one shared suite run against `MemoryFactoryHistory` and, when `DATABASE_URL` is set, `PostgresFactoryHistory` in its own `describe` with its own throwaway schema, emptying both tables before each test (the existing Postgres tests build on each other's rows and stay as they are): `listRunEvents` returns every event of an in-flight run and of the newest ended runs, and leaves out older ones past `endedLimit`.
- Same suite: an in-flight id with a `design finished` event counts against `endedLimit`; an empty `inFlightIds` returns only ended runs; two ended runs with the same start are cut by `runId` descending; a run starting at `…04Z` counts as older than one starting at `…04.500Z`.
- Same suite: a run whose every event is `build refused for space` is left out when ended and kept when in flight; a run refused partway is kept; `getRunEvents` returns a refusal-only run and returns nothing for an unknown run.
- Same suite: `pullRequestUrl` is read for `pr opened`, `pr merged` and `pr closed` with a `pr_report`, and is `null` for another event type, another artifact kind, no artifact, a report without one and a report whose `url` isn't a string; `at` comes back as an ISO string ending in `Z`.
- `factoryRuns.lib.test.ts`, titles: `014-recorded-shows` gives `014 Recorded shows`; `recorded-shows` is unchanged.
- `factoryRuns.lib.test.ts`, outcomes: finished beats abandoned beats live beats nothing; pull requests are merged, closed, opened or not opened in that precedence; a pull request with only `pr started` is listed as not opened; build-level events add no pull request.
- `factoryRuns.lib.test.ts`, links: an opened report's address beats a merged one's; the newest wins within a type; an unusable address falls through to the next usable one; `http://`, another host, a query, a fragment, a trailing slash, `/pull/0`, `/pull/07`, `/pull/1/files`, an owner or name of `.` or `..`, and a number too large to be safe are all refused.
- `factoryRuns.lib.test.ts`, search: the contract's example address exactly; `null` for a repo without exactly one `/`, for a segment of `.` or `..`, and for a design with a space, a slash or a quote; `searchUrl` is `null` when a link is stored or the pull request was never opened.
- `factoryRuns.lib.test.ts`, order: events at one time follow the contract's order whatever order they arrive in, an unknown pull request event sits between `pr waiting on owner` and `pr needs attention`, and events at different times are never reordered by type.
- `factoryRuns.lib.test.ts`, in flight: the map skips `complete` builds, is empty with no stored row, and orders by status, then oldest news, then repo, then design number.
- `factory.api.test.ts`, `GET /v1/factory/builds`: 401 without a marge token and with the factory token; empty lists and `snapshotReceivedAt: null` on a new marge; after a push, the exact answer for one in-flight and one ended build, with no `searchUrl` and no `reason`.
- `factory.api.test.ts`, `GET /v1/factory/builds`: in-flight order follows the report, not the events; with 101 ended builds it sends the newest 100 and `truncated: true`, with exactly 100 `false`, and builds in flight never count; a report status of `done` without `design finished` is ended with outcome `null`; a `design finished` build still in the report is ended as finished.
- `factory.api.test.ts`, `GET /v1/factory/builds/:runId`: 401; 400 for `nope` and for an upper-case UUID; 404 for an unknown run and for a run only in the report; the exact answer for a build in flight (with `reason`) and for an ended one (`live: null`), events newest first; a refusal-only run answers 200.
- `factory.api.test.ts`: both reads answer `500 {"error":"internal_error"}` when the history store throws, and the existing snapshot and sync tests pass unchanged.

**Screenshots it must match**

- none

**"Done when" items it delivers**

- none

## PR 2 — feature: see past factory builds and open each one's pull requests

A signed-in user can open History from `/factory`, see the builds in flight and the ended ones, open any build from either page, read its timeline, and reach its pull requests on GitHub. `/factory` rows become links; everything else on it stays as built.

**Changes**

- `client/src/Services/FactoryService.ts`: add the contract's client types, `fetchBuilds()` and `fetchBuild(runId)` (`encodeURIComponent(runId)`), with the same `Authorization` header and `timeout: 15_000` as `fetchFactorySnapshot`.
- New `client/src/hooks/useLoadOnce.ts`: `useLoadOnce<T>(load: () => Promise<T>)` returns `{ state, retry }` with `state.kind` of `loading`, `error`, `notFound` or `loaded` (with `data`). It loads on mount and whenever `load` changes (back to `loading`, and a late answer from the previous `load` or after unmount is ignored). A 400 or 404 is `notFound`; a 401 calls `clearSession()` and navigates to `/?redirectTo=${encodeURIComponent(location.pathname)}` with `replace`; anything else is `error`. Each request has a number from one increasing ref; only the newest request may set state, and cleanup makes its request stale. The retry guard is tied to that number too, not to a shared `inFlight` boolean, so React's StrictMode double mount or a change of run can never leave the page loading. `retry` keeps the current state on screen until the answer and ignores a second press while one is running. No polling. `useFactorySnapshot.ts` is not changed.
- `client/src/utils/factoryOverview.ts`: loosen `isOutOfDate`'s parameter to `{ receivedAt: string | null; serverNow: string }`, remove the now unused `SnapshotResponse` import from `factoryOverview.ts`, change the call in `client/src/Components/FactoryOverview/FactoryOverview.tsx` to `isOutOfDate({ receivedAt, serverNow })`, and in `client/src/utils/factoryOverview.test.ts` drop `catalog` and `snapshot` from the object literal in the "false when receivedAt is null" test (TypeScript's excess property check rejects the extra fields); `/factory` behaves as before.
- New `client/src/utils/factoryHistory.ts`: `formatStarted(iso)` (`Nov 29, 2:24 PM`), `formatDay(iso)` (`Nov 29`), `formatTime(iso)` (`2:24 PM`), each an `Intl.DateTimeFormat("en-US", …)` in the browser's zone; `formatTook(build)` (`formatAge(lastEventAt - startedAt)`, plus ` so far` when `live`); `formatEventType(type)` (first letter capitalised, then `.replace(/\bpr\b/gi, "PR")`); `groupByDay(events)` (consecutive events with the same `formatDay` and local year); `PR_OUTCOME_LABELS` (Merged, Closed, Opened, Not opened).
- New `client/src/Components/FactoryPanels/FactoryPanels.tsx`: move `Panel` and `Banner` out of `FactoryOverview.tsx` unchanged, and add `ErrorPanel({ title, retry })` with the existing text and "Try again" button; `FactoryOverview.tsx` uses all three and renders the same markup as today.
- New `client/src/Components/FactoryHeader/FactoryHeader.tsx`: the header the three factory pages share (email, Sign out, crumbs). `FactoryPage` passes nothing and renders exactly today's markup. The new pages pass their crumbs: on desktop "← marge" to `/home`, then each crumb, `{ label, to? }`: with `to` it is a link in `--sky`, without it plain text in `--cream`; on a phone only a back link, "Factory" to `/factory` on History and "History" to `/factory/history` on the build page, in the size the drawings use. The phone back link has its own class (hidden on desktop, `inline-flex` at 768px and below) instead of `.mobile-only`, whose `display: inline` would break `.back-link`'s layout and 44px height. `PrReviewerPage` is not changed.
- New `client/src/Components/BuildChip/BuildChip.tsx`: one chip for a `BuildSummary` or `BuildDetail`, used by both pages: `live.label` with `roleClass(live.role)`, else "Done" (`role-complete`), "Abandoned" (new `chip--abandoned`, `#F0A35E` on `#F0A35E22`) or "No outcome" (new `chip--none`, muted on `#FFFFFF14`). No dot, no motion, no hours.
- New `client/src/Pages/FactoryHistoryPage/FactoryHistoryPage.tsx` at `/factory/history` (inside `ProtectedRoute` in `App.tsx`): `useLoadOnce(fetchBuilds)`; heading, subtitle "Builds the factory has reported" (as drawn in each state), banner when `isOutOfDate({ receivedAt: snapshotReceivedAt, serverNow })`, the column heads on desktop, the two groups (a group with no builds has no heading), the cap note when `truncated`, and the loading, no-builds and error states. Nothing is dimmed.
- New `client/src/Components/HistoryRow/HistoryRow.tsx`: a `<li>` labelled with the title, whose title is a `<Link to="/factory/builds/<runId>">` stretched over the row. Pills: with a link, `<a target="_blank" rel="noopener noreferrer">` reading `#1172 ↗` (the `↗` is `aria-hidden`, here and in the build page's links) above the stretched link; without, a `<span>` reading `PR 1`. Each pill has a class per outcome and visually hidden outcome text, so a screen reader hears "#1172, merged, opens GitHub in a new tab" or "PR 1, merged". No pull requests shows "—". On a phone it is the card as drawn.
- New `client/src/Pages/FactoryBuildPage/FactoryBuildPage.tsx` at `/factory/builds/:runId` (inside `ProtectedRoute`): `useLoadOnce` over a `useCallback` of `fetchBuild(runId)`. Banner only when `live` and out of date; title, chip, full repo, start, and `Took ${formatTook(build)}` when ended or `formatTook(build)` alone (it already ends in "so far") when `live`; the reason only when `live` and not empty; the pull request list; the timeline; and the loading, "No such build" (with "All builds" to `/factory/history`) and error states. Crumbs: "Software Factory" and "History" are always links; once loaded, the build's title follows as plain text. Loading, "No such build" and error therefore end at the linked "History".
- Build page pull requests, as drawn: "PR n", the outcome pill, then "#N on GitHub ↗" when `pullRequest`, else "Find on GitHub ↗" with "No link stored · searches branch across attempts" when `searchUrl`, else "No link stored" when the outcome isn't `not_opened`, else nothing. Links open with `target="_blank" rel="noopener noreferrer"`. With none: "No pull requests recorded."
- Build page timeline, as drawn: a heading per day, then a list of events with the time, "PR n" or "Build", and `formatEventType(type)`. Every event is listed. Headings are real headings and each day's events a list.
- `client/src/Components/FactoryOverview/BuildRow.tsx`: the title becomes a `<Link>` to `/factory/builds/<runId>` inside the same `build-row__title` element, stretched over the row; "Open PR #N" stays above it.
- `client/src/Pages/FactoryPage/FactoryPage.tsx`: wrap the `h1` in a `div.factory__title` with a "History" `<Link to="/factory/history">` after it, in every state. Update `.factory__body:has(.overview__summary) .factory__heading` in `styles.css` (the -20px and phone -12px margins) to act on the wrapper, so the space under the heading stays as it is. The phone "Updated" time stays where it is too, but must never overlap "History": at 768px and below `.overview__updated` gets `max-width: calc(100% - 288px)`, `white-space: normal` and `text-align: right` (a long time like "23 h 59 min ago" wraps), with `line-height: 16px` so two lines end above the banner and the counts, and at 380px and below it gets `position: static`, `max-width: none`, `flex-shrink: 0` and `white-space: nowrap`, which puts it in the count line's row.
- `client/src/styles.css`, header: the crumbs take the free width (`min-width: 0`), and only the last, plain-text crumb on the build page shrinks, cutting a long title with an ellipsis; links, separators, the email and "Sign out" keep their size. Scope this so `PrReviewerPage`'s header, which shares these classes, looks as it does today.
- `client/src/styles.css`, banner: in the phone block, scope `.overview__banner { order: 1 }` and the `order: 2` rules beside it to `.factory__body:has(.overview__summary)`, so on `/factory` nothing moves and on the two new pages (which have no `.overview__summary`) the banner stays in document order, near the top as drawn.
- `client/src/styles.css`, stretched link: `.build-row` and `.history-row` get `position: relative`; their title link gets `::after { content: ""; position: absolute; inset: 0; z-index: 1 }`; `.build-row__action` and linked pills get `position: relative; z-index: 2`. Hover and `:has(a:focus-visible)` on the title brighten the row's fill (edge rows brighten their own tint, e.g. `#E5484D14` to `#E5484D29`) and underline the title; hovering a pill or "Open PR" doesn't remove the row's hover.
- `client/src/styles.css`, History sizes from the drawings (on a modifier class the two new pages put on their `<main>`, `factory__body--history`; `.factory__body` itself, and so `/factory`, is unchanged): body padding 24px 40px (phone 16px), list gap 6px, row padding 10px 24px, radius 8px, fill `#FFFFFF08`, border `#FFFFFF14`, column gap 24px, columns 120px, 330px, the rest, 150px, 140px; title 15px/700, repo 12px muted, started and took 13px muted; pills 2px 7px, radius 6px, 12px/600, gap 6px, wrapping; phone card padding 12px 14px, gap 7px, radius 10px. Pill colours: merged `--done-text` with a `#4CC38A55` border, opened `--sky`, closed `#FF8A80` with a `#FF8A8088` border, not opened `--dim` with a `#FFFFFF1F` border. Use the existing 768px and 1100px breakpoints; between them the columns shrink and nothing scrolls sideways.
- `client/src/styles.css`, build page sizes from the drawings: title 32px/700 with the chip 14px after it (phone 24px with the chip above), meta 14px muted (phone 12px on two lines), reason 15px, pull requests 480px wide with the timeline beside it and a 56px gap, one column at 1100px and below; pull request row padding 12px 16px; event row padding 6px 0 with a 72px time and a 48px scope (phone 7px 0, scope 40px). Long words wrap.
- `client/src/Components/Icons/Icons.tsx`: add only the icons the drawings use that aren't there yet, in the file's existing style.
- `client/package.json`: put `TZ=UTC ` in front of `vitest` in every script that runs it, so date tests are the same on every machine. `vitest.config.ts` is not changed: it is type-checked without Node types, so `process` there would break `npm run build`.
- `scripts/demo-seed.json`: add events and reports (within the push limits: 500 events, 50 reports) so the demo shows every state by real address: the two builds in the report get a start and a full timeline, with pull requests that have stored links; plus, in the past, a finished build, an abandoned build with an opened pull request that has no stored link and one never opened, a build with a closed pull request, a build with no outcome and no pull requests, and one refused-for-space-only build. `server` tests that read this file, if any, stay green.
- `factory/DEMO.md`: replace "The `/factory` page is still a placeholder and does not display this data." with what `/factory`, `/factory/history` and `/factory/builds/<run>` show, and correct "two builds, one event, one report" to the new sample data, with the addresses of the sample builds worth opening.

**Tests**

- `factoryHistory.test.ts`: `formatStarted`, `formatDay` and `formatTime` in UTC (normalising U+202F), `formatTook` with and without "so far" and for one event ("0 s"), `formatEventType` for `pr opened`, `design claimed`, `preview deployed` and `skipped pr check`, and `groupByDay` across midnight and across a year.
- `FactoryService.test.ts`: `fetchBuilds` and `fetchBuild` call axios with the exact address, header and timeout, and `fetchBuild` encodes the id.
- `FactoryHistoryPage.test.tsx`, list: rows come in the order sent under "In flight" and "Ended"; a group with no builds has no heading; a row shows status, design, short repo, start and took ("so far" only in flight); no pull requests shows "—".
- `FactoryHistoryPage.test.tsx`, links: the row's title links to its build page; a linked pill has the GitHub address, `target="_blank"` and `rel="noopener noreferrer"`; a pill without a link is not a link; each outcome is in a linked pill's accessible name, and in an unlinked pill's text content (a `<span>` has no accessible name); Done, Abandoned and No outcome chips.
- `FactoryHistoryPage.test.tsx`, states: loading; "No builds recorded"; "Couldn't load the history" then "Try again" loading the page; the error panel stays until the retry answers; the cap note only when `truncated`; the banner at just over 3 minutes and not at exactly 3 minutes or with no report; no dimming class; it asks once and never polls.
- `FactoryHistoryPage.test.tsx`, session: signed out goes to `/?redirectTo=%2Ffactory%2Fhistory`; a 401 clears the session and goes to the same place; signing in with that address returns to History.
- `FactoryBuildPage.test.tsx`, header: title, chip, full repo, start, "Took 22 h 48 min" when ended and "14 h 8 min so far" without "Took" in flight; the reason only while in flight and not when empty; crumbs and back links; crumbs stop at "History", still a link to `/factory/history`, while loading, not found and on error.
- `FactoryBuildPage.test.tsx`, pull requests: all four outcomes; a stored link; "Find on GitHub ↗" with its note and the address sent; "No link stored" with neither; "Not opened" with no link and no note; "No pull requests recorded.".
- `FactoryBuildPage.test.tsx`, timeline: every event in the order sent, under day headings, "PR n" or "Build", repeated events not folded, an unknown event type shown in its own words.
- `FactoryBuildPage.test.tsx`, states: loading; 400 and 404 both show "No such build" with "All builds" to `/factory/history`; error and retry; the banner for a build in flight and none for an ended one; 401 goes to `/?redirectTo=` with this page's encoded address; changing the run in the address loads the new one and ignores the old one's late answer; rendered inside `<StrictMode>` it still reaches the loaded state.
- `FactoryPage.test.tsx`: the History link is there when loading, loaded, with nothing in flight, on error and when not connected; each row, Done ones included, links to `/factory/builds/<runId>`; "Open PR #N" still links to the PR reviewer and isn't inside the row's link; "Done 22" isn't a link. One existing test changes: "a done build is listed last, still, with no link and no count" asserts no link at all in the Done row (line 416); it now asserts no "Open PR" link there. Every other existing test passes unchanged.
- `App.test.tsx`: both new addresses render their pages when signed in.
- The whole existing client suite passes with `TZ` set.
- By hand with `make demo-env`, at 1440px and 390px: every state in the screenshots below, keyboard focus order on a row (title, then pills), no sideways scrolling at 320px, 800px and 1100px, and on `/factory` no overlap of the "Updated" time with "History", the counts or the banner at 320px, 360px and 390px with an age of "23 h 59 min ago".

**Screenshots it must match**

- `screenshots/build--abandoned-desktop.png`
- `screenshots/build--abandoned-mobile.png`
- `screenshots/build--done-desktop.png`
- `screenshots/build--done-mobile.png`
- `screenshots/build--error-desktop.png`
- `screenshots/build--error-mobile.png`
- `screenshots/build--loading-desktop.png`
- `screenshots/build--loading-mobile.png`
- `screenshots/build--needs-you-desktop.png`
- `screenshots/build--needs-you-mobile.png`
- `screenshots/build--not-found-desktop.png`
- `screenshots/build--not-found-mobile.png`
- `screenshots/build--out-of-date-desktop.png`
- `screenshots/build--out-of-date-mobile.png`
- `screenshots/build--stopped-desktop.png`
- `screenshots/build--stopped-mobile.png`
- `screenshots/history--100-builds-desktop.png`
- `screenshots/history--100-builds-end-mobile.png`
- `screenshots/history--builds-desktop.png`
- `screenshots/history--builds-mobile.png`
- `screenshots/history--error-desktop.png`
- `screenshots/history--error-mobile.png`
- `screenshots/history--loading-desktop.png`
- `screenshots/history--loading-mobile.png`
- `screenshots/history--no-builds-desktop.png`
- `screenshots/history--no-builds-mobile.png`
- `screenshots/history--out-of-date-desktop.png`
- `screenshots/history--out-of-date-mobile.png`
- `screenshots/overview--busy-desktop.png`
- `screenshots/overview--busy-mobile.png`
- `screenshots/overview--error-desktop.png`
- `screenshots/overview--error-mobile.png`
- `screenshots/overview--loading-desktop.png`
- `screenshots/overview--loading-mobile.png`
- `screenshots/overview--normal-desktop.png`
- `screenshots/overview--normal-mobile.png`
- `screenshots/overview--not-connected-desktop.png`
- `screenshots/overview--not-connected-mobile.png`
- `screenshots/overview--nothing-in-flight-desktop.png`
- `screenshots/overview--nothing-in-flight-mobile.png`
- `screenshots/overview--out-of-date-desktop.png`
- `screenshots/overview--out-of-date-mobile.png`
- `screenshots/overview--row-hovered-desktop.png`

**"Done when" items it delivers**

- 1. On `/factory`, a "History" link beside the heading opens `/factory/history`. It is there in every state, including loading, couldn't load and not connected; "Done 22" in the footer is not a link.
- 2. On `/factory`, clicking anywhere on a row opens that build's page, and "Open PR #N" still opens marge's PR reviewer. Hovering a row, or reaching it with the keyboard, brightens it and underlines its title.
- 3. History lists builds in flight on top in `/factory`'s order, and ended builds below, newest start first. A group with no builds has no heading.
- 4. Each History row shows its status, design, repo, pull requests, start and how long it took ("so far" while in flight), as drawn on desktop and phone.
- 5. On History, a pill with a ↗ opens that pull request on GitHub in a new tab, and clicking anywhere else on the row opens the build's page.
- 6. Pills are green for merged, blue for opened, red for closed and grey for never opened, and a screen reader hears the outcome.
- 7. An ended build whose only events are "build refused for space" is not on History, and its address still opens its page. A build refused partway is on History.
- 8. With more than 100 ended builds, History lists the newest 100 and says so, still lists every build in flight, and an older build's address still opens its page.
- 9. The build page shows the design, status, repo, start and how long it took. While the build is in flight it also shows the factory's reason.
- 10. The build page lists each pull request with its outcome and, where a link is stored, "#N on GitHub ↗", which opens it in a new tab.
- 11. A pull request that was opened but has no stored link shows "Find on GitHub ↗", which opens a GitHub search for its branch, and the note that it searches across attempts. One that was never opened shows "Not opened" and no link.
- 12. The build page's timeline lists every event, newest first, grouped by day, in the factory's own words.
- 13. When the factory has been silent for over 3 minutes, History and the page of a build in flight show the out-of-date banner, and nothing on them is dimmed.
- 14. Both pages show their loading and couldn't-load states, and "Try again" loads the page once the server answers. History with nothing to list says "No builds recorded".
- 15. An address that isn't a known build shows "No such build", and "All builds" opens History.
- 16. Opening either address signed out goes to sign-in and comes back to it. An expired session does the same.
- 17. A stored link that isn't a GitHub pull request address is never shown as a link.

<!-- factory: finished plan for design 30de38d019e0d64f8ee02a63483bfef14d7ed6b90657d5cc19950c58e2dd120a, plan add88186cfec87ded43a2d36adc7e9348d19be178be697ea1b8f3374de1a6c25. Any edit to this file or the design undoes it; run "factory finalize" again. -->
