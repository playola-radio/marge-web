import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  Chapter,
  ChaptersDocument,
  Thread,
  ThreadAnchor,
} from "../../Services/PrReviewerService";
import {
  indexDocument,
  roleOfForRun,
  roleOfForStep,
  runStats,
  shortSha,
  type DocIndex,
  type RoleOf,
} from "./diffModel";
import SplitDiff from "./SplitDiff";
import StepView from "./StepView";
import { useThreads, type AskResult, type ThreadsApi } from "./useThreads";
import {
  AskContext,
  useAsk,
  type AskContextValue,
  type JumpTarget,
  type OpenComposer,
} from "./askContext";
import { ChapterComposer, InlineThread } from "./AskPieces";
import Composer from "./Composer";
import ThreadPanel from "./ThreadPanel";
import { basename, firstQuestion } from "./threadLabels";

const isField = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    el.isContentEditable);

/**
 * The ready page body (reference capture): the chapter rail with progress
 * and the "not in a chapter" bucket, the summary, and the chapters in
 * narrated order — or the plain file order view.
 */
export default function ChaptersView({
  document: doc,
  runId,
  reviewed,
  onToggleReviewed,
  org,
  repo,
  prNumber,
  showNote,
}: {
  document: ChaptersDocument;
  runId: string;
  reviewed: Set<string>;
  onToggleReviewed: (key: string, reviewed: boolean) => void;
  org: string;
  repo: string;
  prNumber: string;
  showNote: (message: string) => void;
}) {
  const api = useThreads(org, repo, prNumber, runId, showNote);
  const [composer, setComposer] = useState<OpenComposer>(null);
  /** Which threads are expanded; survives switching Chapter/File order. */
  const [openThreads, setOpenThreads] = useState<Set<string>>(() => new Set());
  const [jump, setJump] = useState<JumpTarget>(null);
  const jumpSeq = useRef(0);
  const [panelId, setPanelId] = useState<string | null>(null);
  const railBox = useRef<HTMLTextAreaElement>(null);

  const setThreadOpen = useCallback((threadId: string, open: boolean) => {
    setOpenThreads((prev) => {
      if (prev.has(threadId) === open) return prev;
      const next = new Set(prev);
      if (open) next.add(threadId);
      else next.delete(threadId);
      return next;
    });
  }, []);

  const jumpDone = useCallback(
    (nonce: number) => setJump((j) => (j && j.nonce === nonce ? null : j)),
    [],
  );

  const { ask } = api;
  const askNew = useCallback(
    async (anchor: ThreadAnchor, text: string) => {
      const asking = keyState.current.composer;
      const result = await ask(anchor, text);
      if (result.kind === "ok") {
        // Leave alone a composer opened while this question was posting.
        setComposer((c) => (c === asking ? null : c));
        setThreadOpen(result.thread.id, true);
      }
      return result;
    },
    [ask, setThreadOpen],
  );

  const askContext: AskContextValue = {
    api,
    composer,
    setComposer,
    expanded: openThreads,
    setThreadOpen,
    jump,
    jumpDone,
    askNew,
  };

  // Esc closes the panel, else the open composer; / focuses the rail box.
  const keyState = useRef({ panelId, composer, load: api.load });
  keyState.current = { panelId, composer, load: api.load };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keyState.current;
      if (e.key === "Escape") {
        if (k.panelId) setPanelId(null);
        else if (k.composer) setComposer(null);
        return;
      }
      if (
        e.key === "/" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !isField(e.target) &&
        k.load === "ready"
      ) {
        e.preventDefault();
        railBox.current?.focus();
      }
    };
    window.document.addEventListener("keydown", onKey);
    return () => window.document.removeEventListener("keydown", onKey);
  }, []);

  const index = useMemo(() => indexDocument(doc), [doc]);
  const [order, setOrder] = useState<"chapter" | "file">("chapter");
  const firstUnreviewed = () =>
    doc.chapters.find((c) => !reviewed.has(c.key))?.key ?? null;
  const [current, setCurrent] = useState<string | null>(firstUnreviewed);
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(current ? [current] : []),
  );
  const [openExcluded, setOpenExcluded] = useState<string | null>(null);

  const setOpen = (key: string, open: boolean) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });

  const goTo = (key: string, { scroll = true } = {}) => {
    setOrder("chapter");
    setCurrent(key);
    setOpen(key, true);
    if (!scroll) return;
    requestAnimationFrame(() =>
      window.document
        .getElementById(`chapter-${key}`)
        ?.scrollIntoView?.({ behavior: "smooth", block: "start" }),
    );
  };

  const toggleReviewed = (chapter: Chapter) => {
    const marking = !reviewed.has(chapter.key);
    onToggleReviewed(chapter.key, marking);
    if (!marking) return;
    // Marking reviewed collapses the chapter and opens the next unreviewed one.
    const at = doc.chapters.indexOf(chapter);
    const after = [...doc.chapters.slice(at + 1), ...doc.chapters.slice(0, at)];
    const next = after.find((c) => !reviewed.has(c.key));
    setExpanded((prev) => {
      const s = new Set(prev);
      s.delete(chapter.key);
      if (next) s.add(next.key);
      return s;
    });
    setCurrent(next?.key ?? null);
  };

  // A composer whose chapter is folded away or out of view closes, so it
  // doesn't come back (and take focus) when the chapter shows again.
  useEffect(() => {
    if (!composer) return;
    if (order !== "chapter" || !expanded.has(composer.chapterKey))
      setComposer(null);
  }, [composer, expanded, order]);

  const reviewedCount = doc.chapters.filter((c) => reviewed.has(c.key)).length;

  /** A rail row: jump to a line or chapter thread in place, or open the panel. */
  const openThread = (thread: Thread) => {
    const a = thread.anchor;
    if (thread.runId !== runId || a.kind === "general") {
      setPanelId(thread.id);
      return;
    }
    goTo(a.chapterKey, { scroll: false });
    setThreadOpen(thread.id, true);
    jumpSeq.current += 1;
    setJump({ threadId: thread.id, nonce: jumpSeq.current });
  };

  const panelThread = panelId
    ? api.threads.find((t) => t.id === panelId)
    : undefined;

  return (
    <AskContext.Provider value={askContext}>
      <div className="prr-layout">
        <aside className="rail" aria-label="Chapters">
          <h2 className="rail__heading">Chapters</h2>
          <p className="rail__progress-label">
            {reviewedCount} of {doc.chapters.length} reviewed
          </p>
          <div
            className="rail__progress"
            role="progressbar"
            aria-label="Chapters reviewed"
            aria-valuemin={0}
            aria-valuemax={doc.chapters.length}
            aria-valuenow={reviewedCount}
          >
            <div
              className="rail__progress-fill"
              style={{
                width: `${doc.chapters.length ? (100 * reviewedCount) / doc.chapters.length : 0}%`,
              }}
            />
          </div>
          <ol className="rail__list">
            {doc.chapters.map((chapter) => {
              const stats = runStats(index, chapter.runIds);
              const done = reviewed.has(chapter.key);
              return (
                <li key={chapter.key}>
                  <button
                    type="button"
                    className={`rail__item${current === chapter.key ? " rail__item--current" : ""}${done ? " rail__item--reviewed" : ""}`}
                    aria-current={current === chapter.key ? "true" : undefined}
                    onClick={() => goTo(chapter.key)}
                  >
                    <span className="num-badge" aria-hidden="true">
                      {done ? "✓" : chapter.number}
                    </span>
                    <span className="rail__text">
                      <span className="rail__headline">{chapter.headline}</span>
                      <span className="rail__stats">
                        {stats.files.length}{" "}
                        {stats.files.length === 1 ? "file" : "files"} · +
                        {stats.added} −{stats.removed}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          <QuestionsSection
            api={api}
            panelId={panelThread ? panelId : null}
            railBox={railBox}
            onOpen={openThread}
            onAskGeneral={async (text) => {
              const result = await api.ask({ kind: "general" }, text);
              if (result.kind === "ok") setPanelId(result.thread.id);
              return result;
            }}
          />
          <ExcludedList
            doc={doc}
            index={index}
            open={openExcluded}
            onOpen={setOpenExcluded}
          />
        </aside>

        <div className="prr-main">
          {openExcluded ? (
            <ExcludedDiff
              runId={openExcluded}
              doc={doc}
              index={index}
              onClose={() => setOpenExcluded(null)}
            />
          ) : null}
          <section className="summary" aria-labelledby="summary-heading">
            <div className="summary__top">
              <h2 id="summary-heading" className="summary__heading">
                What this PR does
              </h2>
              <span className="order-toggle" role="group" aria-label="Order">
                <button
                  type="button"
                  aria-pressed={order === "chapter"}
                  onClick={() => setOrder("chapter")}
                >
                  Chapter order
                </button>
                <button
                  type="button"
                  aria-pressed={order === "file"}
                  onClick={() => setOrder("file")}
                >
                  File order
                </button>
              </span>
            </div>
            <p className="summary__text">{doc.summary}</p>
            <p className="summary__provenance">
              Written from {doc.commits.length}{" "}
              {doc.commits.length === 1 ? "commit" : "commits"} and the diff
            </p>
            {doc.fallbacks.length ? (
              <p className="summary__fallbacks">
                Generated with fallback for: {doc.fallbacks.join(", ")}
              </p>
            ) : null}
          </section>

          {order === "chapter" ? (
            <ol className="chapters">
              {doc.chapters.map((chapter, chapterIdx) => (
                <ChapterCard
                  key={chapter.key}
                  chapter={chapter}
                  chapterIdx={chapterIdx}
                  index={index}
                  runId={runId}
                  expanded={expanded.has(chapter.key)}
                  current={current === chapter.key}
                  reviewed={reviewed.has(chapter.key)}
                  onExpand={(open) => {
                    setOpen(chapter.key, open);
                    if (open) setCurrent(chapter.key);
                  }}
                  onToggleReviewed={() => toggleReviewed(chapter)}
                />
              ))}
            </ol>
          ) : (
            <FileOrderView doc={doc} index={index} />
          )}
        </div>
        {panelThread ? (
          <ThreadPanel
            thread={panelThread}
            readOnly={panelThread.runId !== runId}
            unread={api.isUnread(panelThread)}
            initial={api.initial}
            onClose={() => setPanelId(null)}
            onSend={(text) => api.sendMessage(panelThread.id, text)}
            onResolve={(resolved) =>
              void api.setResolved(panelThread.id, resolved)
            }
            onSeen={() => api.markSeen(panelThread)}
          />
        ) : null}
      </div>
    </AskContext.Provider>
  );
}

const byOldest = (a: Thread, b: Thread) =>
  Date.parse(a.createdAt) - Date.parse(b.createdAt);

/** The rail's QUESTIONS section (design 004). */
function QuestionsSection({
  api,
  panelId,
  railBox,
  onOpen,
  onAskGeneral,
}: {
  api: ThreadsApi;
  panelId: string | null;
  railBox: React.Ref<HTMLTextAreaElement>;
  onOpen: (thread: Thread) => void;
  onAskGeneral: (text: string) => Promise<AskResult>;
}) {
  const [showResolved, setShowResolved] = useState(false);
  const [showEarlier, setShowEarlier] = useState(false);
  const open = api.current.filter((t) => !t.resolved);
  const resolved = api.current.filter((t) => t.resolved);
  const unread = api.current.filter((t) => api.isUnread(t)).length;
  const ready = api.load === "ready";

  const row = (thread: Thread, earlier = false) => (
    <li key={thread.id}>
      <QuestionRow
        thread={thread}
        unread={api.isUnread(thread)}
        earlier={earlier}
        selected={panelId === thread.id}
        onClick={() => onOpen(thread)}
      />
    </li>
  );

  return (
    <section className="questions" aria-labelledby="questions-heading">
      <h2 id="questions-heading" className="questions__heading">
        Questions
        {ready && api.current.length > 0 ? (
          <span className="questions__count">
            {" "}
            {api.current.length}
            {unread > 0 ? ` · ${unread} unread` : ""}
          </span>
        ) : null}
      </h2>
      <Composer
        compact
        placeholder="Ask anything about this PR…"
        disabled={!ready}
        inputRef={railBox}
        onSubmit={onAskGeneral}
      />
      {api.load === "loading" ? (
        <p className="questions__status" role="status">
          Loading your questions…
        </p>
      ) : api.load === "error" ? (
        <div className="questions__status" role="alert">
          <p>Couldn't load your questions.</p>
          <button type="button" className="prr-button" onClick={api.retry}>
            Try again
          </button>
        </div>
      ) : (
        <>
          {api.current.length === 0 ? (
            <p className="questions__empty">
              Questions you ask here, about a chapter, or about selected lines
              are listed here. Only you can see them.
            </p>
          ) : open.length === 0 ? null : (
            <ul className="questions__list" aria-label="Your questions">
              {open.map((t) => row(t))}
            </ul>
          )}
          {resolved.length > 0 ? (
            <div className="questions__fold">
              <button
                type="button"
                className="questions__fold-toggle"
                aria-expanded={showResolved}
                onClick={() => setShowResolved((v) => !v)}
              >
                {showResolved ? "▾" : "▸"} {resolved.length} resolved
              </button>
              {showResolved ? (
                <ul className="questions__list" aria-label="Resolved questions">
                  {resolved.map((t) => row(t))}
                </ul>
              ) : null}
            </div>
          ) : null}
          {api.earlier.length > 0 ? (
            <div className="questions__fold">
              <button
                type="button"
                className="questions__fold-toggle"
                aria-expanded={showEarlier}
                onClick={() => setShowEarlier((v) => !v)}
              >
                {showEarlier ? "▾" : "▸"} {api.earlier.length} on earlier
                revisions
              </button>
              {showEarlier ? (
                <ul
                  className="questions__list"
                  aria-label="Questions on earlier revisions"
                >
                  {api.earlier.map((t) => row(t, true))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

function QuestionRow({
  thread,
  unread,
  earlier,
  selected,
  onClick,
}: {
  thread: Thread;
  unread: boolean;
  earlier: boolean;
  selected: boolean;
  onClick: () => void;
}) {
  const a = thread.anchor;
  const waiting = thread.status === "queued" || thread.status === "asking";
  let status: React.ReactNode = null;
  if (!earlier) {
    if (unread) {
      status = (
        <span className="qrow__status qrow__status--ready">
          <span className="unread-dot" aria-hidden="true" /> Answer ready
        </span>
      );
    } else if (thread.resolved) {
      status = <span className="qrow__status">Resolved</span>;
    } else if (waiting) {
      status = (
        <span className="qrow__status">
          Asking…{thread.activity ? ` ${thread.activity}` : ""}
        </span>
      );
    } else if (thread.status === "failed") {
      status = (
        <span className="qrow__status qrow__status--failed">
          Couldn't answer
        </span>
      );
    } else {
      status = <span className="qrow__status">Answered</span>;
    }
  }
  return (
    <button
      type="button"
      className={`qrow${unread ? " qrow--unread" : ""}${selected ? " qrow--open" : ""}${thread.resolved || earlier ? " qrow--muted" : ""}`}
      aria-current={selected ? "true" : undefined}
      onClick={onClick}
    >
      <span className="qrow__tag">
        {a.kind === "lines" ? (
          <>
            <code className="qrow__file">
              {basename(a.path)}:{a.end}
            </code>
            {thread.chapterNumber !== null ? (
              <span className="qrow__ch"> ch {thread.chapterNumber}</span>
            ) : null}
          </>
        ) : a.kind === "chapter" ? (
          <span className="pill">Chapter {thread.chapterNumber ?? "?"}</span>
        ) : (
          <span className="pill">General</span>
        )}
        {earlier ? (
          <code className="qrow__sha"> at {shortSha(thread.headSha)}</code>
        ) : null}
      </span>
      <span className="qrow__question">{firstQuestion(thread)}</span>
      {status}
    </button>
  );
}

/** A chapter card's foot: its chapter threads and Ask about this chapter. */
function ChapterFoot({
  chapter,
  expanded,
  onExpand,
}: {
  chapter: Chapter;
  expanded: boolean;
  onExpand: () => void;
}) {
  const ask = useAsk()!;
  const threads = ask.api.current
    .filter(
      (t) => t.anchor.kind === "chapter" && t.anchor.chapterKey === chapter.key,
    )
    .sort(byOldest);
  const composing =
    ask.composer?.kind === "chapter" && ask.composer.chapterKey === chapter.key;
  if (!expanded && threads.length === 0) return null;
  return (
    <div className="chapter-foot">
      {threads.map((t) => (
        <InlineThread
          key={t.id}
          thread={t}
          forceCollapsed={!expanded}
          onMarkerClick={
            expanded
              ? undefined
              : () => {
                  onExpand();
                  ask.setThreadOpen(t.id, true);
                }
          }
        />
      ))}
      {!expanded ? null : composing ? (
        <ChapterComposer
          chapterKey={chapter.key}
          chapterNumber={chapter.number}
        />
      ) : (
        <div className="chapter-foot__ask">
          <button
            type="button"
            className="prr-button"
            disabled={ask.api.load !== "ready"}
            onClick={() =>
              ask.setComposer({ kind: "chapter", chapterKey: chapter.key })
            }
          >
            Ask about this chapter
          </button>
          <span className="chapter-foot__hint">
            Select line numbers in a diff to ask about specific lines.
          </span>
        </div>
      )}
    </div>
  );
}

function ChapterCard({
  chapter,
  chapterIdx,
  index,
  runId,
  expanded,
  current,
  reviewed,
  onExpand,
  onToggleReviewed,
}: {
  chapter: Chapter;
  chapterIdx: number;
  index: DocIndex;
  runId: string;
  expanded: boolean;
  current: boolean;
  reviewed: boolean;
  onExpand: (open: boolean) => void;
  onToggleReviewed: () => void;
}) {
  const stats = runStats(index, chapter.runIds);
  const roleOfs = useMemo(
    () =>
      chapter.steps.map((_, stepIdx) =>
        roleOfForStep(index, chapterIdx, stepIdx),
      ),
    [chapter.steps, chapterIdx, index],
  );
  const headingId = `chapter-${chapter.key}-heading`;
  return (
    <li
      id={`chapter-${chapter.key}`}
      className={`chapter${expanded ? " chapter--expanded" : ""}${current ? " chapter--current" : ""}`}
      aria-labelledby={headingId}
    >
      <div className="chapter__head">
        <span className="num-badge" aria-hidden="true">
          {chapter.number}
        </span>
        <div className="chapter__titles">
          <h3 id={headingId} className="chapter__headline">
            <button
              type="button"
              className="chapter__toggle"
              aria-expanded={expanded}
              onClick={() => onExpand(!expanded)}
            >
              {chapter.headline}
              <span className="chapter__caret" aria-hidden="true">
                {expanded ? "▾" : "▸"}
              </span>
            </button>
          </h3>
          <p className="chapter__meta">
            {stats.files.join(" · ")} · +{stats.added} −{stats.removed} ·{" "}
            {stats.commits.length === 1 ? "commit" : "commits"}{" "}
            {stats.commits.map(shortSha).join(", ")}
          </p>
        </div>
        <button
          type="button"
          className={`reviewed-toggle${reviewed ? " reviewed-toggle--on" : ""}`}
          aria-pressed={reviewed}
          aria-label={`Reviewed: ${chapter.headline}`}
          onClick={onToggleReviewed}
        >
          <span aria-hidden="true">{reviewed ? "✓" : "○"}</span> Reviewed
        </button>
      </div>
      {chapter.intro ? <p className="chapter__intro">{chapter.intro}</p> : null}
      {expanded ? (
        <ol className="steps">
          {chapter.steps.map((step, stepIdx) => (
            <StepView
              key={stepIdx}
              step={step}
              index={index}
              roleOf={roleOfs[stepIdx]}
              runId={runId}
              chapterKey={chapter.key}
              stepIdx={stepIdx}
              chapterNumber={chapter.number}
            />
          ))}
        </ol>
      ) : null}
      <ChapterFoot
        chapter={chapter}
        expanded={expanded}
        onExpand={() => onExpand(true)}
      />
    </li>
  );
}

/** "(lines 8–14)": where an excluded run sits, to tell same-file runs apart. */
function linesOf(index: DocIndex, runId: string): string {
  const run = index.runsById.get(runId);
  const range = run?.newRange ?? run?.oldRange;
  if (!range) return "";
  const [from, to] = range;
  return from === to ? `(line ${from})` : `(lines ${from}–${to})`;
}

function ExcludedList({
  doc,
  index,
  open,
  onOpen,
}: {
  doc: ChaptersDocument;
  index: DocIndex;
  open: string | null;
  onOpen: (runId: string | null) => void;
}) {
  const byPath = new Map<string, { runId: string; reason: string }[]>();
  for (const ex of doc.excluded) {
    const path = index.runsById.get(ex.runId)?.path ?? "(unknown file)";
    byPath.set(path, [...(byPath.get(path) ?? []), ex]);
  }
  return (
    <section className="excluded" aria-labelledby="excluded-heading">
      <h2 id="excluded-heading" className="excluded__heading">
        Not in a chapter
      </h2>
      {doc.excluded.length === 0 ? (
        <p className="excluded__none">Every change is in a chapter.</p>
      ) : (
        <ul className="excluded__list">
          {[...byPath].map(([path, items]) => (
            <li key={path}>
              <span className="excluded__path">{path}</span>
              <ul>
                {items.map((ex) => (
                  <li key={ex.runId}>
                    <button
                      type="button"
                      className="excluded__reason"
                      aria-expanded={open === ex.runId}
                      onClick={() =>
                        onOpen(open === ex.runId ? null : ex.runId)
                      }
                    >
                      {ex.reason}
                      {items.length > 1 ? (
                        <span className="excluded__lines">
                          {" "}
                          {linesOf(index, ex.runId)}
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ExcludedDiff({
  runId,
  doc,
  index,
  onClose,
}: {
  runId: string;
  doc: ChaptersDocument;
  index: DocIndex;
  onClose: () => void;
}) {
  const run = index.runsById.get(runId);
  const reason = doc.excluded.find((e) => e.runId === runId)?.reason;
  const file = run ? index.filesByPath.get(run.path) : undefined;
  const hunks = (file?.hunks ?? []).filter((h) =>
    h.lines.some((l) => l.runId === runId),
  );
  const roleOf = roleOfForRun(runId);
  return (
    <section
      className="block excluded-diff"
      aria-label="Change not in a chapter"
    >
      <div className="block-head">
        <span className="block-head__path">{run?.path}</span>
        <span className="excluded-diff__reason">
          Not in a chapter: {reason}
        </span>
        <button type="button" className="link-button" onClick={onClose}>
          Close
        </button>
      </div>
      {hunks.length === 0 ? (
        <p className="block__empty">
          {file?.binary
            ? "Binary file — no line changes to show."
            : "No line changes to show (a rename or mode change)."}
        </p>
      ) : (
        hunks.map((hunk, i) => (
          <SplitDiff
            key={i}
            hunk={hunk}
            roleOf={roleOf}
            focus={new Set([runId])}
          />
        ))
      )}
    </section>
  );
}

/** The final diff grouped by file in path order; every changed line badged with its chapter. */
function FileOrderView({
  doc,
  index,
}: {
  doc: ChaptersDocument;
  index: DocIndex;
}) {
  const files = [...doc.files].sort((a, b) => a.path.localeCompare(b.path));
  const badgeOf = (runId: string | undefined) => {
    const p = runId ? index.placements.get(runId) : undefined;
    return p?.kind === "chapter" ? String(p.number) : "—";
  };
  const roleOf: RoleOf = (runId) => {
    const p = runId ? index.placements.get(runId) : undefined;
    if (!p) return null;
    return p.kind === "excluded"
      ? { role: "excluded" }
      : { role: "this", chapter: p.number };
  };
  return (
    <ol className="file-order" aria-label="Files">
      {files.map((file) => (
        <li key={file.path} className="block">
          <div className="block-head">
            <span className="block-head__path">{file.path}</span>
            <span className="block-head__status">{file.status}</span>
          </div>
          {file.hunks.length === 0 ? (
            <p className="block__empty">
              {file.binary ? "Binary file." : "No line changes."}
            </p>
          ) : (
            file.hunks.map((hunk, i) => (
              <SplitDiff
                key={i}
                hunk={hunk}
                roleOf={roleOf}
                badgeOf={badgeOf}
              />
            ))
          )}
        </li>
      ))}
    </ol>
  );
}
