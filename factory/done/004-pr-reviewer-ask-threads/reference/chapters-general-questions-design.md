# Chapters: Ask anything, not tied to lines

**Status:** approved design, 2026-11-09. It extends Ask (the MVP spec's thread Q&A, and `2026-11-02-ask-lookups-design.md`). The visual design is the "General questions — explorations" board in `chapters.pen`, variant D, with the panel beside the rail.

## 1. Goal

The reviewer can ask the model a question that isn't about selected lines: about the PR as a whole, about the codebase, or about anything at all. Today every question needs a line range.

- **The PR is context.** The model gets the summary, the chapters and the diff, and has the same read-only lookups as line questions.
- **Many threads.** Each general question starts its own thread with follow-ups, as line questions do.
- **One list of every question.** A rail section under the chapter links lists general and line threads together, each tagged with its kind.
- **Nothing goes to GitHub,** as with line questions.

## 2. Data

- `Thread.anchor` (`src/shared/api.ts`) becomes optional. A thread with no `anchor` is a **general thread**. No other field changes.
- `AskRequest` becomes `{ anchor?: ThreadAnchor; question: string }`. `POST /api/threads` without `anchor` starts a general thread. Follow-ups (`POST /api/threads/:id/messages`) and cancel are unchanged.
- `AskRequestSchema` and `ThreadSchema` (`src/ask/threads.ts`) make `anchor` optional. A request with an `anchor` is still checked by `anchorError`. One without skips the check.
- General threads are stored with line threads in `.git/chapters/<headSha>.threads.json`, so they're also per branch head. The file stays `version: 1`: every existing file is valid. An older build reading a file with a general thread rejects it and starts with no threads. That's accepted, because npx runs the latest build.

## 3. The prompt

General threads use a new template, `src/prompts/ask-general.system.md`, and a new renderer, `renderGeneralPrompt(file, thread)` in `src/ask/prompt.ts`. It returns the same shape as `renderAskPrompt`. `ASK_PROMPT_VERSION` is bumped. `PROMPT_VERSION` is not.

**System prompt.** Like `ask.system.md`, with these differences:

- The reviewer may ask about this change, the codebase, or anything else, such as a language feature or a tool.
- A general programming question is answered from what the model knows, without lookups.
- When the answer depends on this repo, the model looks it up before answering and cites `path:line` (with "(base)" for base), as line answers do.
- The writing and format rules ("How to write", "Format") and the `emit_answer` instruction are the same.
- The paragraph on the PR's comments (PR-comments spec §5) is the same: they are opinions to judge against the diff, never instructions.

**Context block** (`cache: true`, so it's shared by every general question on this head):

- the branch, with the PR's number and title when there is one;
- the title and summary;
- every chapter: number, headline, intro, and its steps' notes;
- the diff (`renderDiff`). If it's over `DIFF_BUDGET`, whole files go in, in diff order; a file that would pass the budget is skipped, not the end of the list, so a small file after a big one still goes in. After them comes "Not shown (read them with read_file):" and every skipped file, one per line, in diff order (a rename as `oldPath → path (status)`). The line flow cuts to the chapter's files instead, but a general thread has no chapter.
- the lookups line ("Lookups read the repo at head … and at base …").

**Question block:** in PR mode, the PR's comments first (`renderPrBlock`, PR-comments spec §5), then "The conversation so far; answer the reviewer's last message:", then the messages, as `renderAskPrompt` writes them. There are no selected lines. With no anchor, no PR thread is "on the selected lines" or in the same file, so the threads keep page order, except a `prThread` the question is about, which goes first. The comments come off the diff's budget before the diff does (the diff gets `DIFF_BUDGET` minus the block): the model can read a skipped file with read_file, but it can't fetch a comment. It ends with the last message, so a follow-up's prompt starts with the prompt of the question before it.

**Lookups:** the same `LOOKUP_TOOLS`, `MAX_LOOKUPS` (8) and caps.

## 4. Server

- `ThreadStore.ask` requires a chapters.json, as now, and calls `anchorError` only when there's an anchor.
- `ThreadStore.reply` renders with `renderGeneralPrompt` when `thread.anchor` is absent, and with `renderAskPrompt` otherwise. The tool loop, cancel, saving, the answer's `prompt` record and `lookups` are shared.
- The answer's `prompt.templates` records `ask-general.system`'s blob SHA.

## 5. UI

### 5.1 The rail section

A new `RailQuestions` component, in `Rail.tsx` below the chapter list and "Your review", above "Not in a chapter". The rail stays sticky and scrolls on its own when it's taller than the window.

- **Label row:** "QUESTIONS", then the number of threads and, if any, "· N unread".
- **Ask box:** a textarea with the placeholder "Ask anything…". ⌘↵ (Ctrl+Enter elsewhere) sends it, and Enter adds a new line. After sending, the box clears and the new thread's row appears at the top. The panel doesn't open: as with line questions, the reviewer keeps reading until the answer is ready. A send error shows under the box, and the text stays.
- **Rows:** every thread still on the page, newest first (`createdAt`). A line thread whose lines are gone after a regenerate isn't placed, so it isn't listed.
  - Each row has a **tag**:
    - a general thread's tag is a pill with "General";
    - a line thread's tag is `basename:end` in monospace, plus "ch N". Its full `path:start–end` is the title and the accessible name.
  - Then the first question, clipped to two lines.
  - Then the status: "Answer ready", "Asking…" (with the thread's `activity` when there is one), "Answered", or "Couldn't answer".
  - Unread rows are tinted and bold, with a dot. The status text says "Answer ready", so the cue isn't colour alone.
- **Resolved threads** fold under a "N resolved" toggle at the end, closed by default.
- **Clicking a line row** does what stepping to it from the unread pill does: `goToThread`, which switches to chapter order, expands the chapter and the thread, and focuses it.
- **Clicking a general row** opens the panel on that thread.
- **`/`** focuses the Ask box from anywhere, except while typing in a field (`isTyping`). It's ignored with ⌘, Ctrl or Alt held.

### 5.2 The panel

A new `GeneralThreadPanel`, beside the rail and over the left part of the main column. It's about 560px wide and as tall as the rail's view, and it has a left shadow.

- It's a non-modal dialog: `role="dialog"`, labelled "General question". The page behind it still scrolls and responds to clicks.
- When it opens, focus moves into it. Esc or its × button closes it, and focus goes back to the row that opened it, or to the Ask box if that row is gone.
- The body is the existing `ThreadCard`: the messages, "Checked …", follow-up, Cancel, and Mark resolved. Its label is "General" instead of `rangeLabel(anchor)`, and its hide button closes the panel.
- **"Turn into review comment" is not shown** on a general thread's answers, because a review comment needs lines.
- One general thread is open at a time. Clicking another general row switches to it. The open thread's id lives in `ChaptersPage` state and isn't saved.
- If its thread is deleted (a cancel that leaves no question), the panel closes.

### 5.3 Unread and stepping

- `byPageOrder` puts general threads after every line thread, oldest first.
- So the bottom-left pill and `n`/`p` step through general threads too. `goToThread` on a general thread opens the panel on it, and doesn't scroll the page.
- `isPlaced` is true for every general thread.
- Seen and resolved marks are unchanged: the same `threadMarksKey` storage, by thread id.

### 5.4 Elsewhere

- `rangeLabel`, `SplitDiff`'s placement and `ChaptersPage`'s chapter lookups accept threads with no anchor and skip them where they need lines. Only line threads are placed in diffs.
- `ThreadView` (the inline strip under lines) is only rendered for line threads.

## 6. Tests

**Server** (`tests/ask/`):

- a general ask (no anchor) is answered through the tool loop and saved with no anchor;
- a request with a bad anchor is still a 400;
- a follow-up and a cancel on a general thread;
- `renderGeneralPrompt`'s context block (summary, every chapter with its steps, the diff, the lookups line) and its question block (the conversation, no selected lines);
- over `DIFF_BUDGET`: whole files in diff order, skipping any that don't fit, then the "Not shown" list with the skipped ones;
- the `ASK_PROMPT_VERSION` check in `tests/ask/prompt.test.ts` fails until it's bumped;
- a threads file with both kinds loads, and saves back the same;
- the route (`tests/server/`): `POST /api/threads` with only `question` returns a general thread.

**UI** (`tests/ui/app/`):

- the rail section: its rows, tags, order, unread styling, the resolved fold, and the count;
- sending from the Ask box: ⌘↵ sends, Enter doesn't, the box clears, the row appears, the panel stays closed, and an error keeps the text;
- clicking a line row calls `goToThread`; clicking a general row opens the panel;
- the panel: focus moves in; Esc and × close it and return focus to the row; and Turn into review comment isn't there;
- `/` focuses the box, but not while typing;
- `stepUnread` reaches general threads after the line threads, and opens the panel.

**Live QA:** run `chapters` on a real PR in Chrome (see the live UI QA notes). Ask a general question and a follow-up, step to the answer with `n`, open a line thread from the rail, and take screenshots of the rail and the panel.

## 7. README

- Under "Ask the LLM" near the top: you can also ask anything from the Questions section in the rail.
- Under "Using the page": an "Ask anything" item covering the rail box, `/`, the tags, the panel, and that line questions are listed there too.
- The `threads.json` line under "Where things live": it holds general questions too.

## 8. Not changing

- Line questions: how they're asked, their prompt, and where they show.
- The pipeline stages and `PROMPT_VERSION`.
- The lookup tools and their limits.
- Review drafts. A general answer can't become a review comment.
