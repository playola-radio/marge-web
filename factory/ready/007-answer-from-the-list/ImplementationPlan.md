# 007-answer-from-the-list — Implementation plan

The design files beside this plan are the truth; this plan only says how to build them.

One PR against `main`. The server adds each waiting build's newest answer to the snapshot reply. The client moves the
build page's answer form into one shared component (Design.md decision 8) and puts it in the `/factory` row of any
build with `ownerBlocker`. The demo script that plays the factory's pickup also turns the answered build to Running,
so every drawn state can be shown in `make demo-env`. The repo has no `CHANGELOG.md` or `changelog.d/`, so the PR says
so in its body. The PR is low-risk: no migration, no new stored field, no new dependency.

| PR | Title | Depends on | Hard |
|---|---|---|---|
| 1 | feature: answer a waiting factory build right from the factory list | — | no |

## PR 1 — feature: answer a waiting factory build right from the factory list

On `/factory`, a build stopped on a question for the owner shows an answer box under its message. The owner types the
answer and presses Send there, sees "Sent — waiting for the factory", and the row turns Running once the factory picks
it up. "Ready to merge" rows are unchanged.

**Changes**

- `server/src/lib/ownerAnswers/ownerAnswers.lib.ts`: add `newestAnswers(answers: OwnerAnswer[], runIds: Set<string>,
  now: number): Record<string, AnswerView>` — for each `runId` in the set, the answer with the latest `sentAt`, as
  `viewOf(answer, now)`; run ids with no answer get no key.
- `server/src/api/factory/factory.api.ts` `snapshot()`: take one `now = Date.now()` and use it for `readAnswers`,
  `newestAnswers` and `serverNow` (`new Date(now).toISOString()`). Reply with `answers`. The run ids are the
  `snapshot.builds` entries that have `ownerBlocker` and whose status's role (looked up in `catalog.statuses`, as
  `createAnswer` does) is not `complete`. With nothing stored, reply `answers: {}`. Keep every other field as today.
- `client/src/Services/FactoryService.ts`: add `ownerBlocker?: { design: string; pr: number }` to `FactoryBuild`; add
  `answers: Record<string, BuildAnswer>` to both branches of `SnapshotResponse`. In `fetchFactorySnapshot`, default a
  missing `answers` to `{}` (an older server), as `fetchBuild` does for its `answers`.
- `client/src/hooks/usePolledLoad.ts`: make `retry` return the promise from `send()` (it already catches its own
  errors and never rejects) instead of `void send()`. `client/src/hooks/useFactorySnapshot.ts`: type its `retry` as
  `() => Promise<void>`. Existing callers that ignore the result need no change.
- New `client/src/Components/OwnerAnswer/OwnerAnswer.tsx`: move from `client/src/Pages/FactoryBuildPage/AnswerSection.tsx`
  the `SEND_ERRORS`, `NETWORK_ERROR`, `MAX_CHARS`, `AnswerStatus` and the form (textarea, note, Send/Sending… button,
  error line, the 401 redirect). Export:
  - `AnswerForm({ runId, idPrefix, onSent, waiting = false })`, where `onSent: () => void | Promise<void>`.
    `idPrefix` keeps the textarea's `id`, `aria-describedby` and label unique when several rows are on one page.
    `blocked = submitting || waiting`, as `AnswerSection` computes today: the button is disabled when the trimmed text
    is empty or `blocked`, and shows `SpinnerIcon` with "Sending…" while `blocked`. The `<textarea>` is disabled while
    `submitting`. The build page passes `waiting`; the list row never does (it shows no form while an answer is
    `sending`). On a 201 it `await`s `onSent()`, then clears the text, then ends
    `submitting`, so the form never flashes back to an empty box before the reload lands. On a 409 it shows the
    message and calls `onSent()`. The note and the button sit together in a `div.answer-form__footer`; the error line
    comes after the footer.
  - `AnswerCard({ answer, serverNow })` — "Your answer · <name> · <age>", the text and `AnswerStatus`. `<age>` is
    "just now" when `ageMs(serverNow, answer.sentAt)` is under 60 s, else `` `${formatAge(ms)} ago` `` (both from
    `client/src/utils/factoryOverview.ts`).
  - `AnswerStatus({ answer })`. Wording: `committed` and `not_waiting` unchanged. `sending` becomes "Sent — waiting
    for the factory to pick it up. The build restarts as soon as it does." with `SpinnerIcon` before it. `no_answer`
    becomes "The factory hasn't picked this up in 15 minutes. Is it running? You can send it again." with
    `ClockAlertIcon` before it (both icons exist in `client/src/Components/Icons/Icons.tsx`).
  `AnswerStatus` wraps its text and links in one `<span>`, after the optional icon, so the `committed` line's links
  and " · " wrap inline. Move `client/src/Pages/FactoryBuildPage/ExternalLink.tsx` to
  `client/src/Components/ExternalLink/ExternalLink.tsx` and update its importers, so a component never imports from
  a page.
  The note's copy becomes "Committed to git on the pull request's branch, so never paste secrets. The build restarts
  as soon as the factory picks it up."
- `client/src/Pages/FactoryBuildPage/AnswerSection.tsx`: keep its section, heading and answer list (still dated with
  `formatStarted`), and use `AnswerForm` (passing `waiting={answers.some((a) => a.status === "sending")}`) and
  `AnswerStatus` from `OwnerAnswer`. Type its `onSent` prop, and `FactoryBuildPage.tsx`'s `Loaded` `onSent`, as
  `() => void | Promise<void>`. Its form stays stacked as today (note
  above a left-aligned Send); only the copy, colours and icons above change (Design.md decision 8).
- `client/src/Components/FactoryOverview/BuildRow.tsx`: take `answer: BuildAnswer | undefined` and
  `onSent: () => Promise<void>`. When `build.ownerBlocker` is set and `!complete` (already computed in the
  component), render a `div.build-row__answer` as a direct child of `<li className="build-row">`, after the stage
  block, never inside the title's `<Link>`. Per Design.md decision 4 it holds `AnswerCard` (with `serverNow`) when
  `answer?.status` is `sending`, `no_answer` or `not_waiting`, then `AnswerForm` unless the status is `sending`.
  `idPrefix` is `build.runId`.
- `client/src/Components/FactoryOverview/FactoryOverview.tsx`: type `Props.retry` as `() => Promise<void>`; pass
  `answers` and `onSent={retry}` into `Loaded`, and from there `answer={answers[build.runId]}` and `onSent` to each
  `BuildRow`.
- `client/src/styles.css`:
  - `.build-row__reason`: `position: relative; z-index: 2` (and `align-self: flex-start`), so the message can be
    selected without opening the build page. Skip any part marge-web PR #46 already put on `main`.
  - Desktop `.build-row`: add `row-gap: 12px`, so the answer area does not sit flush under the message.
  - `.build-row__answer`: `position: relative; z-index: 2; display: flex; flex-direction: column; gap: 10px` (card
    above form when both show); on desktop `grid-column: 2 / 4` (the Design and Stage columns); on a phone the full
    card width.
  - `.answer-form__footer`: `margin-top: 12px`, and `margin-top: 0` on `.answer-form__footer .add-form__hint`. By
    default stacked (`display: flex; flex-direction: column; align-items: flex-start; gap: 12px`), which keeps the
    build page's look. `.build-row__answer .answer-form__footer` on desktop: a row with
    `justify-content: space-between; align-items: center; gap: 16px`; at the phone breakpoint, stacked with
    `align-items: stretch` and `.sun-button` at `width: 100%`.
  - `.answer-form__input:disabled`: dimmed (`opacity: 0.6`), no text cursor.
  - `.answer-card`: border `1px solid #FFFFFF1A`, background `#FFFFFF0A`, radius 8 px, padding 12 px 14 px, as drawn.
  - `.answer__status--sending` and `.answer__status--no_answer` only: `display: flex; align-items: flex-start;
    gap: 6px`, the icon `flex-shrink: 0` with a 2 px top offset; `--sending` in `var(--sky)`, `--no_answer` in
    `var(--no-progress)` (orange). `.answer__status` stays block-level for `committed` and `not_waiting`.
  - The answer textarea stays at 16 px on a phone (no zoom on focus).
- `scripts/demo-factory-answer.mjs`: when it reports an owner answer as `committed`, push the seed with that build's
  `status` set to `running`, `reason` `"Implementing."` and no `ownerBlocker`, as the real factory's next report does.
  `make demo-env` resets it.
- `factory/DEMO.md` "Answering a waiting build": say the answer box is on `/factory` as well as the build page, and that
  after `make demo-factory-answer` the build turns Running and the box goes away (run `make demo-env` to reset).

**Tests**

- Server `ownerAnswers.lib.test.ts`: `newestAnswers` returns the latest-`sentAt` answer per run id; skips run ids not in
  the set; gives no key to a run with no answers; reports `no_answer` for an answer sent 15 minutes before `now`.
- Server `factory.api.test.ts`: update the "never reported" test (it asserts the reply's exact keys) to include
  `answers: {}`; `answers` is `{}` when nothing is stored; has the newest answer for a build with `ownerBlocker`; has no
  key for a build without `ownerBlocker`, nor for a complete one, even when it has stored answers; leaves `catalog`,
  `snapshot` and `receivedAt` unchanged.
- Client `FactoryService.test.ts`: update the `fetchFactorySnapshot` expectation for `answers`; a reply without
  `answers` gives `answers: {}`.
- Client `factoryOverview.test.ts`: add `answers: {}` to its `SnapshotResponse` fixtures.
- Client `usePolledLoad` (its existing test file, or a new one beside it): `retry()` returns a promise that resolves
  after the reload's state is set.
- Client `FactoryPage.test.tsx` (add `answers` to its fixtures and mock `axios.post`): a build with `ownerBlocker` shows
  the answer box; a `needs_you` build without `ownerBlocker` shows "Open PR" and no box; a complete build with
  `ownerBlocker` shows no box; whitespace-only text keeps Send disabled; Send posts the trimmed text and asks for the
  snapshot again; while posting, the button reads "Sending…" and both it and the textbox are disabled; the form does
  not return to an empty box before the reload resolves; typed text survives a 30-second poll; a `sending` answer
  shows the card ("just now") and no box; a `no_answer` answer sent 17 minutes before `serverNow` shows the card ("17 min ago") and the box; a `not_waiting` answer shows
  the card and the box; a `committed` newest answer shows an empty box and no card; a network failure keeps the typed
  text and shows "Couldn't send. Try again."; a 409 `not_waiting` and a 409 `already_pending` each show their message
  and reload; a 401 goes to sign in with `redirectTo=/factory`; two waiting rows get distinct textarea ids; the answer
  area is not inside the row's link.
- Client `FactoryBuildPage.test.tsx`: the existing answer tests still pass, updated only for the copy changes; while an
  answer is `sending`, Send stays disabled and reads "Sending…" (as today); a `committed` answer's branch and commit
  links still render.

**Screenshots it must match**

- `screenshots/factory-list-desktop--waiting.png`
- `screenshots/factory-list-mobile--waiting.png`
- `screenshots/factory-list-desktop--ready-to-send.png`
- `screenshots/factory-list-mobile--ready-to-send.png`
- `screenshots/factory-list-desktop--sending.png`
- `screenshots/factory-list-mobile--sending.png`
- `screenshots/factory-list-desktop--sent.png`
- `screenshots/factory-list-mobile--sent.png`
- `screenshots/factory-list-desktop--factory-not-answering.png`
- `screenshots/factory-list-mobile--factory-not-answering.png`
- `screenshots/factory-list-desktop--could-not-send.png`
- `screenshots/factory-list-mobile--could-not-send.png`
- `screenshots/factory-list-desktop--after-pickup.png`
- `screenshots/factory-list-mobile--after-pickup.png`

**"Done when" items it delivers**

- 1. On `/factory`, a build stopped on a question for the owner shows an answer box under its message, on desktop and
- 2. A "Needs you" build that is ready to merge shows no answer box, only "Open PR".
- 3. Typing an answer and pressing Send shows "Sending…", then the answer card with "Sent — waiting for the factory to
- 4. After a reload, the sent answer and its status still show on the row.
- 5. When the factory picks the answer up, the row turns Running and its answer area goes away within one refresh.
- 6. After 15 minutes with no pickup, the row says the factory hasn't picked it up and offers the box again.
- 7. A failed send keeps the typed text and shows the reason in red.
- 8. Typing in the box, selecting the row's message and pressing Send never open the build page.
- 9. The build page's answer box works as before, with the list's wording, colours and icons for its note and status lines.

<!-- factory: finished plan for design 879eabd5590f0a1e3d726fe68114fd66c03567f4b5e357187b17d17a882fa7e8, plan bf2646bee9f5c37a94cace036caeece9a1cad7357001a5fdf1e1a9a300a464d8. Any edit to this file or the design undoes it; run "factory finalize" again. -->
