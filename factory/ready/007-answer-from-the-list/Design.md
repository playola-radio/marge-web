# 007 — Answer from the list

**Repo:** `marge-web` (client `client/`, server `server/`). Base branch: `main` (repo default; no `develop`).
**Built on:** `main` @ `9eaa861`. **Factory read at:** `playola-radio/factory` PR #43
(https://github.com/playola-radio/factory/pull/43) @ `28b78ab`. That PR makes the factory send `ownerBlocker` and
take answers from marge. Until it is merged and deployed, no live build carries `ownerBlocker`, so the box from this
design shows only in the demo environment. No other factory change is needed.

## Who and why

**Who:** Brian and the few allowlisted Playola operators from design 001, on a phone or a desktop.

**Intent:** When a build stops on a question only the owner can answer, let the owner read the question and type the
answer right on `/factory`, without opening the build page. The factory restarts the build as soon as it picks the
answer up.

**Out of scope:**

- Emailing the person who started the pull request or merged the design when a build gets stuck (a later design).
- Any change to the build page's own answer box (design from marge-web PR #43). It stays as it is.
- Editing or withdrawing an answer once sent.
- Changing the wording of the factory's `reason`. Marge shows it as the factory sends it.
- "Ready for you to merge" rows. They also say "Needs you", but they need a review on GitHub, not an answer, so they
  keep only "Open PR" (decision 1).

**Realistic sizes:**

- Builds on `/factory`: up to 8 in flight today; the server accepts up to 50.
- Builds waiting on an answer at once: 0 or 1 today, at most one per watched repo (about 6).
- Answer text: a sentence or two; the server's limit is 16,000 characters.
- Stored answers: the newest 20 across all builds, kept 7 days (unchanged).

## Screens

Canvas: `design/marge.pen`, zones "007 — Answer from the list — Waiting for your answer" and "007 — Answer from the
list — States". Every state is drawn at desktop (1440 wide) and phone (390 wide). Each starts from design 006's
"Overview with Repos — Normal" screen. Row 014 is a build ready to merge; row 015 is a build waiting on an answer.
Loading, couldn't load, out of date, nothing running and not connected yet are unchanged from designs 002, 005 and
006. A build waiting on an answer is drawn in none of them, because the answer area adds nothing to them (decision 7).

**Address:** `/factory` (signed in only, as in 001).
**Reached by:** "Software Factory" on `/home`, the header's "Software Factory" link, or the address directly (unchanged).
**Left by:** unchanged. A row still opens its build page. The answer box, the Send button and the answer card sit above
the row's link, so typing, selecting and pressing Send never open the build page.

**What a waiting row adds.** A row whose build has `ownerBlocker` gets an answer area under its message. On desktop it
spans the Design and Stage columns. On a phone it fills the card below the message. All other rows are unchanged.

### Waiting for your answer

![Waiting — desktop](screenshots/factory-list-desktop--waiting.png)
![Waiting — phone](screenshots/factory-list-mobile--waiting.png)

An empty box with the placeholder "Tell the factory how to get past this", the note "Committed to git on the pull
request's branch, so never paste secrets. The build restarts as soon as the factory picks it up." and a dimmed "Send".
The row's message is the factory's full `reason`. It can be selected and copied (marge-web PR #46).

### Ready to send

![Ready to send — desktop](screenshots/factory-list-desktop--ready-to-send.png)
![Ready to send — phone](screenshots/factory-list-mobile--ready-to-send.png)

Text typed. "Send" is lit. Text that is only spaces keeps "Send" dimmed. Typing is kept when the list refreshes every
30 seconds.

### Sending

![Sending — desktop](screenshots/factory-list-desktop--sending.png)
![Sending — phone](screenshots/factory-list-mobile--sending.png)

The box dims and "Send" becomes a spinner with "Sending…". Neither can be used until the request ends.

### Sent, waiting for the factory

![Sent — desktop](screenshots/factory-list-desktop--sent.png)
![Sent — phone](screenshots/factory-list-mobile--sent.png)

The box is replaced by the answer card: "Your answer · <name> · <age>", the text, and "Sent — waiting for the factory to
pick it up. The build restarts as soon as it does." It comes from the snapshot reply, so it stays after a reload and
shows on every signed-in screen. A second answer cannot be sent while this one waits (the server answers
`already_pending`).

### Factory not answering

![Factory not answering — desktop](screenshots/factory-list-desktop--factory-not-answering.png)
![Factory not answering — phone](screenshots/factory-list-mobile--factory-not-answering.png)

After 15 minutes with no pickup, the card's line becomes "The factory hasn't picked this up in 15 minutes. Is it
running? You can send it again." in orange, and an empty box returns under it so the answer can be sent again.

### Couldn't send

![Couldn't send — desktop](screenshots/factory-list-desktop--could-not-send.png)
![Couldn't send — phone](screenshots/factory-list-mobile--could-not-send.png)

The typed text stays and "Send" is lit again. A red line under the footer says what went wrong, with the build page's
messages: "Couldn't send. Try again." (network or server error); "The factory says this build isn't waiting for an
answer any more." (`not_waiting`); "An answer is already on its way to the factory. Wait for it to be picked up."
(`already_pending`); "Write an answer first, up to 16,000 characters." (`invalid_answer`). After `not_waiting` or
`already_pending` the list reloads at once. A `401` sends the user to sign in, then back to `/factory`.

### After pickup

![After pickup — desktop](screenshots/factory-list-desktop--after-pickup.png)
![After pickup — phone](screenshots/factory-list-mobile--after-pickup.png)

The factory commits the answer and restarts the build in the same step. Its next report shows the build as Running,
with no `ownerBlocker`, so the answer area is gone. The summary counts move with it. The committed answer, its branch
and its commit stay on the build page.

## Decisions

1. **The box shows only when the build has `ownerBlocker`.** The factory sets it only while a build is parked on a
   question for the owner (`needs owner:` or `demo env does not enable this feature:`). A "Needs you" row that is
   ready to merge has no `ownerBlocker`, so it keeps just "Open PR". (Owner, 2026-12-26.)
2. **The box is always open on a waiting row**, not behind an "Answer" button: one step fewer, and rarely more than one
   such row. (Owner, 2026-12-26.)
3. **The row shows a live status after sending, and it survives a reload.** `GET /v1/factory/snapshot` adds each
   waiting build's newest answer (see `ApiContract.md`). (Owner, 2026-12-26.)
4. **Which answer the row shows.** For a build with `ownerBlocker`, only its newest answer, and only when that answer is
   `sending`, `no_answer` or `not_waiting`. A `committed` newest answer on a build that is waiting again means the
   build stopped on a new question, so the row shows a fresh, empty box. The build page keeps every answer.
5. **"Committed" is not drawn on the list.** The build stops waiting in the same step, so the next report removes the
   answer area. The build page shows the committed answer with its links.
6. **The list asks again at once after a send** (and after `not_waiting` or `already_pending`), instead of waiting for
   the 30-second poll, so "Sent" shows immediately.
7. **An out-of-date list still shows the box.** The answer waits on marge until the factory reports again; the
   15-minute "not answering" line covers a factory that stays away. The out-of-date banner already says the factory is
   quiet.
8. **One answer component for both pages.** The build page's answer form, error messages and status lines move into one
   shared component that both pages use, so their wording cannot drift apart. The build page's layout is unchanged;
   it takes the list's wording for three lines (the note under the box, the "Sent — waiting…" line and the
   15-minute line) and the list's status colours and icons (sky with a spinner while sending, orange with a clock
   after 15 minutes).
9. **No stored model change.** Answers stay in the existing `factory:owner_answers` row. Nothing new is stored. The
   snapshot reply reads that row, which it does not read today.
10. **Layout: one direction**, the answer area under the row's message, approved by the owner on the canvas
    (2026-12-26).

### Audit (step 6)

- **Consistency:** reuses the build page's input, note, button, error and status copy, and the `answer-form__*` styles.
  The new snapshot field follows the build page's `AnswerView` shape. Endpoints keep their methods; no `PATCH`.
- **Completeness:** a sent answer can be followed to pickup or to the 15-minute line, and sent again from there. Every
  send error leaves a way forward. Loading, error, out-of-date, empty and not-connected states keep their existing
  screens (checked in `FactoryOverview.tsx`). Entry point checked: `/factory` route in `client/src/App.tsx` and its
  links on `/home` (`TitlePage.tsx`) and in every factory page's "Software Factory" crumb exist today.
- **Fewer inputs:** the build, design and pull request come from the row; the author comes from the signed-in user.
  The only input is the answer text.
- **One source of truth:** the answer and its status live only in `factory:owner_answers`. The list and the build page
  both read it through `viewOf`; nothing is copied into the snapshot row.
- **Fewest fields:** one new reply field, `answers`, holding at most one answer per waiting build.
- **Copy and density:** at 8 builds with one waiting, the list grows by about 190 px on desktop and 260 px on a phone.

## Done when

- [ ] On `/factory`, a build stopped on a question for the owner shows an answer box under its message, on desktop and
      on a phone.
- [ ] A "Needs you" build that is ready to merge shows no answer box, only "Open PR".
- [ ] Typing an answer and pressing Send shows "Sending…", then the answer card with "Sent — waiting for the factory to
      pick it up", without leaving `/factory`.
- [ ] After a reload, the sent answer and its status still show on the row.
- [ ] When the factory picks the answer up, the row turns Running and its answer area goes away within one refresh.
- [ ] After 15 minutes with no pickup, the row says the factory hasn't picked it up and offers the box again.
- [ ] A failed send keeps the typed text and shows the reason in red.
- [ ] Typing in the box, selecting the row's message and pressing Send never open the build page.
- [ ] The build page's answer box works as before, with the list's wording, colours and icons for its note and status lines.
