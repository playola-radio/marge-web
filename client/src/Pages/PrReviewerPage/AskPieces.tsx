import type { Thread, ThreadAnchor } from "../../Services/PrReviewerService";
import Composer from "./Composer";
import ThreadView from "./ThreadView";
import { linesLabel } from "./threadLabels";
import { askHint, useAsk, type OpenComposer } from "./askContext";

/** A current thread in place: a marker, or expanded. */
export function InlineThread({
  thread,
  forceCollapsed = false,
  onMarkerClick,
}: {
  thread: Thread;
  /** On a collapsed chapter card threads are always markers. */
  forceCollapsed?: boolean;
  onMarkerClick?: () => void;
}) {
  const ask = useAsk()!;
  const { api } = ask;
  const collapsed = forceCollapsed || !ask.expanded.has(thread.id);
  return (
    <ThreadView
      thread={thread}
      unread={api.isUnread(thread)}
      initial={api.initial}
      collapsed={collapsed}
      onToggle={
        collapsed && onMarkerClick
          ? onMarkerClick
          : () => ask.setThreadOpen(thread.id, collapsed)
      }
      onSend={(text) => api.sendMessage(thread.id, text)}
      onResolve={(resolved) => {
        void api.setResolved(thread.id, resolved);
        // Mark resolved folds the thread back to its marker.
        if (resolved) ask.setThreadOpen(thread.id, false);
      }}
      onSeen={() => api.markSeen(thread)}
      jumpNonce={
        ask.jump?.threadId === thread.id && !collapsed
          ? ask.jump.nonce
          : undefined
      }
      onJumpDone={ask.jumpDone}
    />
  );
}

/** The composer under selected lines. */
export function LineComposer({
  composer,
  chapterNumber,
}: {
  composer: Extract<OpenComposer, { kind: "lines" }>;
  chapterNumber: number;
}) {
  const ask = useAsk()!;
  const anchor: ThreadAnchor = {
    kind: "lines",
    chapterKey: composer.chapterKey,
    step: composer.step,
    path: composer.path,
    side: composer.side,
    start: composer.start,
    end: composer.end,
  };
  const label = linesLabel(anchor as Extract<ThreadAnchor, { kind: "lines" }>);
  return (
    <div
      className="new-question"
      role="group"
      aria-label={`Ask about ${label}`}
    >
      <div className="new-question__head">
        <span>Ask about {label}</span>
        <span className="new-question__esc">Esc to cancel</span>
      </div>
      <Composer
        placeholder="Ask about these lines…"
        hint={askHint(chapterNumber)}
        initial={composer.draft}
        autoFocus
        onChange={(text) => {
          composer.draft = text;
        }}
        onCancel={() => ask.setComposer(null)}
        onSubmit={(text) => ask.askNew(anchor, text)}
      />
    </div>
  );
}

/** The composer at a chapter card's foot. */
export function ChapterComposer({
  chapterKey,
  chapterNumber,
}: {
  chapterKey: string;
  chapterNumber: number;
}) {
  const ask = useAsk()!;
  return (
    <div
      className="new-question new-question--chapter"
      role="group"
      aria-label={`Ask about chapter ${chapterNumber}`}
    >
      <div className="new-question__head">
        <span>Ask about chapter {chapterNumber}</span>
        <span className="new-question__esc">Esc to cancel</span>
      </div>
      <Composer
        placeholder="Ask about this chapter…"
        hint={askHint(chapterNumber)}
        autoFocus
        onCancel={() => ask.setComposer(null)}
        onSubmit={(text) => ask.askNew({ kind: "chapter", chapterKey }, text)}
      />
    </div>
  );
}
