# Chapters: Ask can look up code outside the diff

**Status:** approved design, 2026-10-30; written up 2026-11-02. It extends Ask (the thread Q&A in `2026-10-20-chapters-mvp-design.md` and the PR mode spec). Outline, write and summarize are unchanged: they still see only the diff.

## 1. Goal

When the answer to a question depends on code outside the diff, the model looks it up and cites what it read. It doesn't reply "the diff doesn't show `get_pairing`".

The motivating case is vaas-verification-engine#4034. The question was about a call to `get_pairing`. The model couldn't see that function and said so. `git grep -n "def get_pairing"` finds it at `core/models.py:812`.

- **Read-only lookups**, over the repo chapters already has, at the tour's `baseSha` and `headSha`:
  - PR mode uses the bare clone under `~/.cache/chapters/repos/…` or the user's own clone, whichever `chapters pr` used.
  - Local mode uses the user's repo.
- **Only git.** Every lookup is `git` run through `execFile`, with no shell, at those two commits. The model never sees the work tree, the index or other branches.
- **Bounded.** A question gets at most 8 lookups. Each result is capped, and cancelling the question stops the loop.
- **Visible.** While the model looks things up, the thread says what it is doing. Each answer then lists what was checked.

## 2. The lookups

The model has three lookup tools, plus `emit_answer`. Paths are relative to the repo root. A missing path, a folder where a file was expected, a bad regex, a binary file or the like comes back as an error result (`is_error`), never as a failed question.

| Tool | Input | What it does |
| --- | --- | --- |
| `read_file` | `path`, `ref?` (`"head"`, the default, or `"base"`), `start?`, `end?` | Runs `git cat-file blob <sha>:<path>`. Returns the lines numbered, at most 400 per read, starting at `start` (default 1). It ends with how to read the rest. |
| `search` | `pattern`, `path?` | Runs `git grep -n -I -E -e <pattern> <headSha> -- <path>`. Returns up to 100 `path:line:text` matches, then how many more there were. |
| `list_dir` | `path` (`""` for the root) | Runs `git ls-tree <headSha>` on the folder. Lists its entries, folders with a trailing `/`. |

- **File types and paths come from `git ls-tree`.** It reads trees, which every clone has. A clone without blobs (a blobless clone) has trees, so asking what a path is never fetches anything.
- **Lines are clipped.** Any line over 500 characters is clipped, for example in a minified file.
- **Lookups run at the repo's root,** `workRoot(gitCwd)`, so a pathspec means the same in local mode (where `gitCwd` may be a subfolder) as in a bare clone.

### 2.1 Blobless clones

`chapters pr`'s bare clones are blobless (`--filter=blob:none`). The model reading a file fetches that one blob through git's lazy fetch, which is fine. A search would lazily fetch every file it reads, one round trip each, so it fetches first.

- **Detecting a partial clone.** `git config --get-regexp '^remote\..+\.promisor$'` names the promisor remote. With none, the repo has every blob and there's nothing to fetch.
- **Listing what's missing.** `git ls-tree -r <head>` gives the blob ids. `git rev-list --objects --no-walk --missing=print --stdin` prints the missing ones with a `?` prefix and fetches nothing.
- **Fetching them, in one batch:**
  `git -c fetch.negotiationAlgorithm=noop fetch -q --no-tags --no-write-fetch-head --recurse-submodules=no --filter=blob:none --stdin <promisor>`
  with the missing ids on stdin.
  - This is what git's own lazy fetch does, but for the whole batch at once.
  - The clones already store their credential config (`GH_CREDENTIALS`, `initPrOnly`), so no `-c` credential flags are needed.
- **When it runs.**
  - A partial clone that isn't shallow fetches all of head's blobs once, before its first search.
  - A failed fetch isn't kept. The next search tries again.

### 2.2 PR-only clones

Over `PR_ONLY_ABOVE_KB` (1 GB), `chapters pr` keeps a shallow, partial clone. Fetching all of head's blobs could mean gigabytes, so:

- **Search must name a path** in a shallow partial clone. Without one, the tool returns an error asking for a folder.
- **The path is capped** at 3,000 files (`SCOPED_SEARCH_MAX_FILES`). The search fetches the missing blobs under that path, in one batch as in §2.1, then runs `git grep`.
- **`read_file` and `list_dir` work as anywhere else.**

## 3. The loop

The loop is `LlmClient.toolLoop(req)`, beside `structured()`. Both the gateway and the fake implement it with one shared loop, `runToolLoop(send, req)` in `src/llm/toolLoop.ts`. A client supplies `send(messages) → message`: the gateway streams it, and the fake returns scripted turns.

- **The same tools on every turn,** the lookups first and `emit_answer` last.
  - Adding, removing or changing a tool would drop the prompt cache and, on Opus 5.5, the model's earlier thinking.
  - `tool_choice` is `auto`, because a forced choice is a 400 while the model thinks. Parallel tool calls are allowed.
- **History is append-only.**
  - Each response's `content` goes back verbatim as the assistant message, thinking blocks and their signatures included.
  - Each lookup turn's results go in one user message, tool_result blocks first.
- **The budget is 8 lookups** (`MAX_LOOKUPS`).
  - Once they are used up, the results message ends with a text block: "No lookups left. Answer now by calling emit_answer."
  - A lookup asked for past the budget isn't run. It gets an `is_error` result saying so.
  - The loop makes at most `MAX_LOOKUPS + 2` requests.
- **The loop ends** when:
  - the model calls `emit_answer`; or
  - the model stops calling tools, in which case its text is the answer (the fallback `structured()` callers already have); or
  - the request bound is reached.
- **Results are capped.** A result over 20,000 characters (`RESULT_MAX_CHARS`) is cut, with a note saying how much was left out.
- **Errors.**
  - Lookup failures are error results.
  - Cancel aborts the HTTP call in flight. It also stops the loop before the next lookup or request.
- **Prompt caching.**
  - The user prompt is two text blocks: a context block (the tour header and the diff) with `cache_control`, then the selected lines and the conversation. Follow-ups and the loop's later turns read the cached context.
  - Each request also marks the last block of its newest user message, so every loop turn reads the turns before it. Moving that marker is neither a cache nor a thinking-history edit.
- **What it returns.** The answer tool's input, the final text and stop reason, and the thinking blocks, usage, HTTP attempts and number of turns summed over the loop.

## 4. The prompt

- **`ask.system.md` is rewritten for lookups.**
  - When the answer depends on code outside the diff (a function the lines call, a caller, a config value, a test), the model looks it up before answering.
  - It searches for a definition, then reads around it.
  - It cites code it relied on as `path:line`.
  - It says what it couldn't check only when the lookups didn't settle it.
- **The context block names the two commits** the lookups read: head (the branch) and base (before the change).
- **`ASK_PROMPT_VERSION`** (`src/ask/prompt.ts`) starts at `2026-11-02.1`.
  - Each answer records it as `prompt.askVersion`, beside `version` (`PROMPT_VERSION`) and the template hashes.
  - `PROMPT_VERSION` is unchanged, so tours and stage caches stay valid.

## 5. Threads and the UI

- **`Thread.activity?: string`** says what the model is doing, for example "Searching for `def get_pairing`…" or "Reading core/models.py…".
  - It is set before each lookup and cleared when the question settles or is cancelled.
  - It is never saved: the threads file never has it, and a saved one is ignored on load.
- **`ThreadMessage.lookups?: Lookup[]`** records, on each answer, the lookups that ran without an error. A read records the lines actually read.
  - `{ kind: "read", path, ref, start, end }`
  - `{ kind: "search", pattern, path? }`
  - `{ kind: "list", path }`
- **While asking**, the collapsed strip shows the activity in place of the question, and the expanded card's "Asking…" row shows it after "Asking…".
- **Under each answer**, a muted line lists what was checked, for example "Checked core/models.py:800–830 · 2 searches".
  - Up to three reads are listed, then "+N more".
  - Base reads say "(base)".
  - Folder listings count as "N folders".
- **The compose hint** reads "The model sees chapter N, this step's note and the full diff, and can look up other code in the repo."
- **The README's** "The model sees only the diff" becomes a sentence on lookups.

## 6. Tests

- **The loop** (`runToolLoop`, through the fake):
  - lookups run, and their results go back as tool_result blocks;
  - the budget is enforced, with the no-lookups-left text;
  - over-budget calls get `is_error`;
  - results are clipped;
  - a text answer is the fallback;
  - the request bound holds;
  - cancel stops the loop.
- **The gateway's wire format** (stubbed fetch), across a two-turn loop:
  - the same tools on both turns;
  - thinking echoed verbatim;
  - `cache_control` on the context block and on the newest user block;
  - tool_result blocks with `is_error`;
  - HTTP attempts summed.
- **Lookups**, against real temp repos:
  - a normal repo (reads, ranges, base, folders, binaries, missing paths, search with and without matches, bad regex, caps);
  - a blobless bare clone: one batch fetch, after which `rev-list --missing=print` reports nothing missing;
  - a shallow blobless clone: path required, the file cap, a scoped fetch.
  - The `file://` source sets `uploadpack.allowFilter` and `uploadpack.allowAnySHA1InWant`, so the clone really filters.
- **The thread store:**
  - activity is set during a lookup and cleared after;
  - lookups are recorded on the answer;
  - `askVersion` is recorded;
  - activity isn't saved;
  - cancel during a lookup.
- **The UI:** the activity in the strip and the card, and the checked line under an answer.

## 7. Not changing

- **Outline, write and summarize** still see only the diff.
- **The other prompts.** `PROMPT_VERSION` and the pipeline templates don't change.
- **The server API's shape:** `GET /api/threads` simply carries the new fields.
- **Writes.** No lookup writes to the repo. The only thing a lookup can add to a repo is a fetch of blobs the commits already reference, and only into a partial clone.
