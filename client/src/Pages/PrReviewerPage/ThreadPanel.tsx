import { useEffect, useRef } from "react";
import type { Thread } from "../../Services/PrReviewerService";
import { shortSha } from "./diffModel";
import { panelTitle } from "./threadLabels";
import ThreadView from "./ThreadView";
import type { AskResult } from "./useThreads";

/**
 * The 560px non-modal side panel (design 004): whole-PR threads, and
 * earlier-revision threads read-only. Closed with ✕ or Esc (ChaptersView).
 */
export default function ThreadPanel({
  thread,
  readOnly,
  unread,
  initial,
  onClose,
  onSend,
  onResolve,
  onSeen,
}: {
  thread: Thread;
  readOnly: boolean;
  unread: boolean;
  initial: string;
  onClose: () => void;
  onSend: (text: string) => Promise<AskResult>;
  onResolve: (resolved: boolean) => void;
  onSeen: () => void;
}) {
  const title = panelTitle(thread);
  // Move keyboard focus into the panel when it opens or shows another thread.
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeButton.current?.focus();
  }, [thread.id]);
  return (
    <aside className="thread-panel" aria-label={title}>
      <div className="thread-panel__head">
        <div>
          <h2 className="thread-panel__title">{title}</h2>
          {readOnly ? (
            <p className="thread-panel__subtitle">
              Chapters for <code>{shortSha(thread.headSha)}</code> — an earlier
              revision of this PR
            </p>
          ) : null}
        </div>
        <button
          ref={closeButton}
          type="button"
          className="thread-panel__close"
          aria-label="Close"
          onClick={onClose}
        >
          ✕
        </button>
      </div>
      <div className="thread-panel__body">
        <ThreadView
          key={thread.id}
          thread={thread}
          unread={unread}
          initial={initial}
          inPanel
          readOnly={readOnly}
          onSend={onSend}
          onResolve={onResolve}
          onSeen={onSeen}
        />
      </div>
    </aside>
  );
}
