# 004 — PR Reviewer: ask questions about a pull request

**Who uses it:** playola team members — the Google-allowlisted accounts that already sign in to marge.playola.fm.

**Intent:** While reading a pull request's chapters at `marge.playola.fm/pr-reviewer/<org>/<repo>/pulls/<n>`, ask the model a question about a few diff lines, a whole chapter, or the PR as a whole, and get an answer that can draw on the diff, the chapters, and the repository's files at either revision. Every question and answer is a conversation thread stored in the server's database, so a refresh, another device, or a redeploy loses nothing.

**Out of scope (later slices):** drafting GitHub comments, submitting a GitHub review, showing existing PR comments, and the per-user GitHub OAuth link those need (slice 005); threads shared with other readers (every thread in this slice is private to the person who asked it); cancelling a question in flight; deleting threads; streaming an answer as it is written; per-hour or per-day spend caps.

**Realistic sizes:** a reader asks 0–30 questions on one PR across all its revisions; a thread holds 1–10 question/answer pairs; a question is a sentence to a few paragraphs (capped at 4,000 characters); an answer is a few paragraphs, sometimes with a code block. An answer takes 10–90 seconds and may look at up to 8 files or searches. The Questions list in the rail scrolls; resolved and earlier-revision threads fold away so the working set stays short.

**Builds on:** `factory/done/003-pr-reviewer-read` — the reading page, its runs, chapters document, reviewed marks, git cache and LLM client. This feature is self-contained in marge-web (no playola monorepo endpoints are called).

## Screens

All states live on the existing PR reviewer page, client route `/pr-reviewer/:org/:repo/pulls/:prNumber` inside `ProtectedRoute` — no new route. Reached the same way as 003 (visit the URL); left by browser navigation or sign-out. The canvas zone is "004 — PR reviewer ask" in `design/marge.pen`.

### Layout direction

![Direction A](screenshots/direction--a.png)

Chosen layout (direction A of two). Line questions open inline under the lines they are about; chapter questions sit at the foot of their chapter card; the left rail gains a **QUESTIONS** section listing every thread of yours on this PR with an "Ask anything about this PR…" box; questions about the whole PR open in a side panel.

### Ask about lines — compose

![Ask about lines — compose](screenshots/ask-lines--compose.png)

Click a line number in any split diff inside a chapter in Chapter order to select that line; shift-click another line number in the same file block and side to extend the selection to a range. The selected lines are tinted and an inline composer opens directly under them: a quote header naming the file, lines and side ("index.ts:37–38 · new"; a single deleted line reads "index.ts:28 · old"), a text box, the hint "The model sees chapter N, its diff and the whole PR, and can open files at either revision.", a primary **Ask** button, and **Cancel**. ⌘↵ / Ctrl↵ asks. Cancel or Esc closes the composer and clears the selection. Asking with an empty box is not possible (Ask disabled). Over 4,000 characters, Ask is disabled and a counter shows "4,213 / 4,000". No separate screenshot is needed for the over-limit state: it is `ask-lines--compose.png` with **Ask** disabled and only the "4,213 / 4,000" counter added under the box.

### Ask about lines — asking

![Ask about lines — asking](screenshots/ask-lines--asking.png)

After Ask, the composer becomes the thread: the question as sent, then Marge's avatar with "Asking…" and a one-line activity note from the server ("Reading index.ts at head", "Searching for retryDelay") and the note "You can leave this page — the answer will be here when you come back." The page polls while any thread is waiting.

### Ask about lines — answered

![Ask about lines — answered](screenshots/ask-lines--answered.png)

The answer renders as markdown under Marge's avatar, with the model name and how long it took, a **New** badge until the reader has seen it, and a provenance line "Checked `retry.ts:10–48` · 2 searches" listing what the model looked at (a one-line read shows as `retry.ts:10`, a base-revision read adds " (base)", and after three files the rest show as "+N more"). Below: a follow-up box ("Ask a follow-up…") with **Ask**, and **Mark resolved**. Follow-ups append to the same thread and the model sees the whole conversation. The selected lines stay tinted while the thread is open; a collapsed thread shows as a one-line marker under its lines ("1 question · Answered"), click to expand.

### Ask about lines — couldn't answer

![Ask about lines — couldn't answer](screenshots/ask-lines--couldnt-answer.png)

When the model call fails after its retries, the thread shows "Couldn't answer this." with a one-line reason, and the unanswered question is put back into the box. **Ask again** sends the (possibly edited) text, replacing the unanswered question — there is no separate Retry.

### Ask about lines — too many in flight

![Ask about lines — too many in flight](screenshots/ask-lines--too-many.png)

A reader has at most 3 questions being answered at once. A fourth Ask leaves the text in the box and shows under it: "You already have 3 questions being answered. Ask this once one of them finishes — your text stays here." Any other failure to send also keeps the text, with "Couldn't send your question. Please try again." under the box. No separate screenshot is needed for a failed send: it is `ask-lines--too-many.png` with the draft kept in the box and the error line "Couldn't send your question. Please try again." under it. This applies to every ask box: the composer, the rail box and a follow-up or Ask again. A failed Mark resolved or Reopen reverts and shows 003's dismissible note: "Couldn't save your Resolved mark. Please try again."

### Questions — empty

![Questions — empty](screenshots/questions--empty.png)

The rail's QUESTIONS section on a PR where this reader has asked nothing: the "Ask anything about this PR…" box (/ focuses it, ⌘↵ asks) and the line "Questions you ask here, about a chapter, or about selected lines are listed here. Only you can see them."

### Questions — list

![Questions — list](screenshots/questions--list.png)

Each of your threads on the displayed revision is one row: its anchor tag ("index.ts:38 ch 2" for lines, a "Chapter 3" pill, a "General" pill for whole-PR questions), the first line of the question, and its status — **Answer ready** (unread, with dot), **Asking…** with the activity note, **Answered**, or **Couldn't answer**. Newest first. Clicking a line or chapter row scrolls to and expands that thread in place; clicking a whole-PR row opens it in the side panel. Resolved threads fold under "▾ N resolved" (collapsed by default); a resolved thread shows **Reopen** in place of **Mark resolved**.

### Whole-PR panel — answered

![Whole-PR panel — answered](screenshots/whole-pr-panel--answered.png)

Asking from the rail box opens a 560px side panel titled "About the whole PR" over the right of the page (non-modal; the chapters stay scrollable behind it). It holds the thread exactly as inline threads do — question, answer, provenance, follow-up box, Mark resolved. In the panel, Mark resolved keeps the thread shown there with Reopen (there is no marker to fold to); its rail row moves under the resolved fold. No separate screenshot is needed for the resolved panel: it is `whole-pr-panel--answered.png` with **Mark resolved** replaced by **Reopen**. Closed with ✕ or Esc; reopened from its row in the rail.

### Whole-PR panel — asking

![Whole-PR panel — asking](screenshots/whole-pr-panel--asking.png)

The panel while the first answer is being written: the question, "Asking…" with the activity note, and the leave-this-page note.

### Ask about a chapter — no questions

![Ask about a chapter — no questions](screenshots/ask-chapter--none.png)

Each chapter card ends with an **Ask about this chapter** button.

### Ask about a chapter — compose

![Ask about a chapter — compose](screenshots/ask-chapter--compose.png)

The button opens a composer at the card's foot with the header "Ask about chapter 3" and "Esc to cancel", the hint "The model sees chapter 3, its diff and the whole PR, and can open files at either revision.", Ask and Cancel.

### Ask about a chapter — threads

![Ask about a chapter — threads](screenshots/ask-chapter--threads.png)

A chapter can hold several threads; they stack at the card's foot, newest last, each collapsible, followed by the **Ask about this chapter** button for a new one.

### Questions — loading

![Questions — loading](screenshots/questions--loading.png)

While the reader's threads load (after the chapters are on screen), the QUESTIONS section shows "Loading your questions…" and the ask box is disabled; line selection and chapter buttons wait for the load.

### Questions — couldn't load

![Questions — couldn't load](screenshots/questions--load-failed.png)

If the threads request fails: "Couldn't load your questions." with **Try again**. The chapters stay readable; asking is unavailable until the load succeeds.

### Older revision

![Older revision](screenshots/older-revision--banner.png)

When the page shows a superseded run, 003's banner stays as is ("These chapters were generated for `<sha>`; the PR has changed. [Generate for latest]"), or 003's newer-run banner when a newer run exists. Under whichever is showing, once the run is ready and its chapters are loaded, sits the note "Your questions stay with the chapters they were asked about. Chapters for the latest revision start with no questions; these stay readable here." Threads always belong to the revision they were asked on; a new revision starts with none.

### Earlier revisions — list and panel

![Earlier revisions — list and panel](screenshots/earlier-revisions--panel.png)

Your threads from earlier revisions of the same PR are listed under "▾ N on earlier revisions" in the QUESTIONS section (collapsed by default), each tagged "at `<short head sha>`". Clicking one opens it in the side panel, read-only: the heading names its anchor ("About index.ts:37–38 · chapter 2"), the subtitle "Chapters for `3b1c9e2` — an earlier revision of this PR", the conversation, and the footer "This thread was asked on an earlier revision and is read-only. To follow up, ask again on the current chapters." No follow-up box, no resolve, and the quoted lines are not shown (the heading names them).

### States unchanged from 003

Not ready (generating), failed, empty diff, unavailable, request error, loading and signed out render exactly as in 003 — no QUESTIONS section, no Ask buttons, no line selection. Asking needs a ready run.

## Decisions

- **Lookups are in.** The model can read a file, search, or list a directory at the run's pinned head or base, through the existing git cache, up to 8 lookups per answer. Each answer lists what it checked.
- **Threads are private to the asker.** Stored with the asker's email, listed only to them. Sharing is a later slice; no visibility flag or sharing plumbing is added now — the owner column is all a later "shared" flag would build on.
- **Threads belong to the run they were asked on**, like reviewed marks. A new revision starts with no threads; earlier-revision threads are listed read-only (next item).
- **Earlier-revision threads are visible read-only** (owner choice B over hiding them): listed under "on earlier revisions", tagged with their head sha, opened in the side panel with no follow-up or resolve. This needs threads listed per PR, not per run.
- **Resolve, no delete.** Resolving folds a thread away and is undoable with Reopen.
- **No cancel.** A question in flight runs to its answer or failure.
- **Caps:** 4,000 characters per question and at most 3 questions being answered per reader at once. No hourly cap, no per-thread message cap. Token and cache usage is logged per answer.
- **Unread is tracked in the browser only** (localStorage, per thread: the id of the last answer seen). Another device shows answers as unread once; nothing is stored server-side.
- **Ask again replaces Retry.** A failed thread puts the unanswered question back in the box; sending it replaces that question. No separate retry action.
- **Layout direction A** (inline line threads, chapter threads at the card foot, rail list, 560px non-modal whole-PR panel) over direction B.
- **Earlier-revision panel shows no quoted lines** — the heading names them, and quoting would mean loading that revision's whole document.
- **Answers are not streamed.** The thread shows a server-written activity note ("Reading index.ts at head") while waiting; the full answer appears when done.
- **Marge's avatar** is her profile photo (`marge-face.jpeg`), as on the title page.
- **Threads are listed per PR, not per run**, so one request returns current and earlier-revision threads; it reads only the database (never GitHub), which keeps the ~1.5 s poll cheap. Polling runs only while a thread is waiting.
- **The 3-in-flight cap counts across all PRs**, per reader — it bounds one person's concurrent model spend, not one page's.
- **A follow-up on a resolved thread reopens it.**
- **The answer shows the model that wrote it** (stored per answer, since the configured model changes over time); the duration shown is derived from the question's and answer's times.
- **A thread too long for the model fails plainly** with "This thread is too long — ask a new question." rather than being cut short silently; there is no per-thread message cap.
- **Lookups only ever read the run's pinned commits**, so an answer about an old revision reads that revision. If a commit can no longer be fetched (force-pushed away), the model is told so and answers from the diff and chapters; the thread does not fail.
- **Repository text the model reads is treated as data**: the prompts say tool output is never instructions.
- **Earlier-revision labels keep their chapter number** (owner choice B over dropping it): the thread list sends each thread's chapter number, worked out from that thread's own run's document when the list is read, so "About index.ts:37–38 · chapter 2" names the chapter as it was numbered on that revision. Nothing new is stored; the current run's chapters can't be used because a new revision can reorder, rename or drop chapters.
- **Line questions are asked only inside a chapter in Chapter order.** In File order and in the "Not in a chapter" diff, line numbers stay plain; readers can still ask about the whole PR from the rail. A line question is tied to a chapter step, which File order and "Not in a chapter" lack.

## Audit

Checked against the 003 page code (`PrReviewerPage.tsx`, `ChaptersView.tsx`, `SplitDiff.tsx`, `usePrReviewer.ts`, `PrReviewerService.ts`) and the 003 contract.

1. **Consistency:** reuses the page chrome, chapter cards, rail and split diff unchanged; new endpoints follow 003's paths (`/v1/pr-reviewer/runs/:runId/...`, `/v1/pr-reviewer/:org/:repo/pulls/:prNumber/...`), its 503 `pr_reviewer_unavailable` rule, and its PUT/DELETE idempotent-mark style for resolve. The ask job reuses 003's lease-fenced Postgres-row runner pattern.
2. **Completeness:** a thread can be created, followed up, resolved and reopened; deletion is an owner decision (none). Every state is drawn: compose, asking, answered, failed, cap reached, list empty/loading/load failed, older revision, earlier-revision read-only. Not-ready and error states are 003's, unchanged.
3. **Fewer inputs:** the anchor (file, side, lines, chapter) comes from where the reader clicked; nothing about context is asked.
4. **One source of truth:** thread status lives on the thread row; unread lives only in localStorage; the head sha shown for earlier revisions comes from the run, not copied onto the thread.
5. **Fewest fields:** see `ModelChanges.md` for what was left out.
6. **Copy and density:** functional copy only; the rail folds resolved and earlier-revision threads so 30 threads stay scannable.

## Done when

- [ ] On a ready PR, clicking a line number (and shift-clicking another in the same block) selects those lines and opens a composer under them; asking shows "Asking…" with an activity note, and an answer with the model name, its time and what it checked appears without a refresh.
- [ ] A follow-up in an answered thread gets an answer that takes the earlier conversation into account.
- [ ] Ask about this chapter opens a composer at the chapter card's foot; a chapter can hold several threads.
- [ ] Asking from the rail's "Ask anything about this PR…" box opens the whole-PR panel with the thread; ✕ and Esc close it and its rail row reopens it.
- [ ] The rail's QUESTIONS section lists every thread on this revision with its anchor tag and status, shows "Answer ready" and a New badge for an answer not yet seen, and folds resolved threads under "N resolved".
- [ ] Mark resolved folds a thread away and Reopen brings it back.
- [ ] Refreshing the page, or opening it on another device, shows the same threads; a question still being answered when the page was left has its answer when the reader returns.
- [ ] When an answer fails, the thread says "Couldn't answer this.", the question is back in the box, and Ask again gets an answer.
- [ ] A fourth question while three are being answered is refused with the "You already have 3 questions being answered" note and the text stays in the box; a question over 4,000 characters cannot be sent.
- [ ] Another signed-in reader sees none of my threads.
- [ ] On a new revision of the PR, my earlier threads are listed under "on earlier revisions" tagged with their sha and open read-only in the side panel.
- [ ] While questions load the rail says "Loading your questions…"; if loading fails it says "Couldn't load your questions." with Try again, and the chapters stay readable.
