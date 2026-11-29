import { useEffect, useRef, useState } from "react";
import type { Thread, ThreadMessage } from "../../Services/PrReviewerService";
import margeFace from "../../Assets/marge-face.jpeg";
import { renderMarkdown } from "./markdownBlocks";
import { latestAnswerId } from "./unread";
import {
  statusWord,
  anchorLabel,
  duration,
  firstQuestion,
  provenance,
} from "./threadLabels";
import Composer from "./Composer";
import { isWaiting, type AskResult } from "./useThreads";

const EARLIER_FOOTER =
  "This thread was asked on an earlier revision and is read-only. To follow up, ask again on the current chapters.";

/**
 * One thread as drawn (design 004): collapsed to its one-line marker, or
 * the conversation with its status, its ask box and Mark resolved / Reopen.
 */
export default function ThreadView({
  thread,
  unread,
  initial,
  collapsed = false,
  onToggle,
  inPanel = false,
  readOnly = false,
  onSend,
  onResolve,
  onSeen,
  jumpNonce,
  onJumpDone,
}: {
  thread: Thread;
  unread: boolean;
  /** The reader's initial, for "You". */
  initial: string;
  collapsed?: boolean;
  /** Absent in the panel, where there's no marker to collapse to. */
  onToggle?: () => void;
  inPanel?: boolean;
  readOnly?: boolean;
  onSend: (text: string) => Promise<AskResult>;
  onResolve: (resolved: boolean) => void;
  onSeen: () => void;
  jumpNonce?: number;
  onJumpDone?: (nonce: number) => void;
}) {
  const latest = latestAnswerId(thread);
  const [newShownFor, setNewShownFor] = useState<string | null>(null);
  const shownId = useRef(thread.id);
  const root = useRef<HTMLDivElement>(null);

  // New shows for this viewing of an unseen answer, which counts as seen.
  useEffect(() => {
    if (shownId.current !== thread.id) {
      shownId.current = thread.id;
      setNewShownFor(null);
    }
    if (collapsed || thread.status !== "answered") {
      setNewShownFor(null);
      return;
    }
    if (unread && latest) {
      setNewShownFor(latest);
      onSeen();
    }
    // onSeen is a fresh closure each render; the thread's state decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapsed, thread.id, thread.status, unread, latest]);

  useEffect(() => {
    if (jumpNonce === undefined) return;
    root.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    onJumpDone?.(jumpNonce);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpNonce]);

  const question = firstQuestion(thread);

  if (collapsed) {
    const word = statusWord(thread, unread);
    return (
      <div ref={root} className="thread-marker-wrap">
        <button
          type="button"
          className={`thread-marker${unread ? " thread-marker--unread" : ""}`}
          aria-expanded="false"
          onClick={onToggle}
        >
          {unread ? <span className="unread-dot" aria-label="Unread" /> : null}
          <span className="thread-marker__icon" aria-hidden="true">
            💬
          </span>
          <span className="thread-marker__question">{question}</span>
          <span
            className={`thread-marker__status thread-status--${statusClass(word)}`}
          >
            {word}
          </span>
          <span className="thread-marker__caret" aria-hidden="true">
            ▾
          </span>
        </button>
      </div>
    );
  }

  const waiting = isWaiting(thread);
  const lastUser = [...thread.messages]
    .reverse()
    .find((m) => m.role === "user");
  const lastId = thread.messages[thread.messages.length - 1]?.id ?? "none";
  const boxKey = `${thread.id}-${thread.status}-${lastId}`;
  const context =
    thread.anchor.kind === "lines"
      ? "Follow-ups keep this thread's lines and earlier answers as context."
      : thread.anchor.kind === "chapter"
        ? "Follow-ups keep this thread's chapter and earlier answers as context."
        : "Follow-ups keep this thread's earlier answers as context.";

  let box: React.ReactNode = null;
  if (!readOnly) {
    if (thread.status === "failed") {
      box = (
        <Composer
          key={boxKey}
          placeholder="Ask again…"
          label="Ask again"
          initial={lastUser?.body ?? ""}
          hint="Sending again replaces the unanswered question."
          submitLabel="Ask again"
          onSubmit={onSend}
        />
      );
    } else if (thread.status === "answered") {
      box = (
        <Composer
          key={boxKey}
          placeholder="Ask a follow-up…"
          hint={context}
          onSubmit={onSend}
        />
      );
    } else if (inPanel) {
      box = (
        <Composer
          key={boxKey}
          placeholder="Ask a follow-up…"
          hint="You can follow up once this answer arrives."
          disabled
          onSubmit={onSend}
        />
      );
    }
  }

  const resolveButton =
    !readOnly && !waiting ? (
      <button
        type="button"
        className="link-button thread__resolve"
        onClick={() => onResolve(!thread.resolved)}
      >
        {thread.resolved ? "Reopen" : "Mark resolved"}
      </button>
    ) : null;

  return (
    <div
      ref={root}
      className={`thread${inPanel ? " thread--panel" : ""}`}
      role="group"
      aria-label={`Thread: ${question}`}
    >
      {inPanel ? (
        resolveButton ? (
          <div className="thread__panel-actions">{resolveButton}</div>
        ) : null
      ) : (
        <div className="thread__head">
          <span className="thread__icon" aria-hidden="true">
            💬
          </span>
          <span className="thread__label">
            {anchorLabel(thread)} · {thread.messages.length}{" "}
            {thread.messages.length === 1 ? "message" : "messages"}
          </span>
          {resolveButton}
          {onToggle ? (
            <button
              type="button"
              className="thread__collapse"
              aria-label="Collapse thread"
              aria-expanded="true"
              onClick={onToggle}
            >
              ▴
            </button>
          ) : null}
        </div>
      )}
      <div className="thread__messages">
        {thread.messages.map((m, i) =>
          m.role === "user" ? (
            <UserMessage key={m.id} message={m} initial={initial} />
          ) : (
            <AnswerMessage
              key={m.id}
              message={m}
              question={thread.messages[i - 1]}
              isNew={m.id === newShownFor && m.id === latest}
            />
          ),
        )}
        {waiting ? (
          <div className="msg">
            <img className="msg__avatar" src={margeFace} alt="" />
            <div className="msg__body">
              <div className="msg__who">Marge</div>
              <p className="thread__asking" role="status">
                <span className="spinner-ring" aria-hidden="true" />
                <span>Asking…</span>
                {thread.activity ? (
                  <span className="thread__activity"> {thread.activity}</span>
                ) : null}
              </p>
              <p className="thread__leave">
                {inPanel
                  ? "You can close this panel or leave the page — the answer will be here when you come back."
                  : "You can leave this page — the answer will be here when you come back."}
              </p>
            </div>
          </div>
        ) : null}
        {thread.status === "failed" ? (
          <div className="msg">
            <img className="msg__avatar" src={margeFace} alt="" />
            <div className="msg__body">
              <div className="msg__who">Marge</div>
              <p className="thread__failed" role="alert">
                Couldn't answer this.
                {thread.failure ? ` ${thread.failure}` : ""}
              </p>
            </div>
          </div>
        ) : null}
      </div>
      {box ? <div className="thread__box">{box}</div> : null}
      {readOnly ? <p className="thread__readonly">{EARLIER_FOOTER}</p> : null}
    </div>
  );
}

function statusClass(word: string): string {
  switch (word) {
    case "Answer ready":
      return "ready";
    case "Couldn't answer":
      return "failed";
    case "Asking…":
      return "asking";
    default:
      return "done";
  }
}

function UserMessage({
  message,
  initial,
}: {
  message: ThreadMessage;
  initial: string;
}) {
  return (
    <div className="msg">
      <span className="msg__avatar msg__avatar--you" aria-hidden="true">
        {initial}
      </span>
      <div className="msg__body">
        <div className="msg__who">You</div>
        <p className="msg__text">{message.body}</p>
      </div>
    </div>
  );
}

function AnswerMessage({
  message,
  question,
  isNew,
}: {
  message: ThreadMessage;
  question: ThreadMessage | undefined;
  isNew: boolean;
}) {
  const took =
    question && question.role === "user"
      ? duration(question.createdAt, message.createdAt)
      : null;
  const checked = provenance(message.lookups);
  return (
    <div className="msg">
      <img className="msg__avatar" src={margeFace} alt="" />
      <div className="msg__body">
        <div className="msg__who">
          Marge
          <span className="msg__meta">
            {[message.model, took].filter(Boolean).join(" · ")}
          </span>
          {isNew ? <span className="new-badge">New</span> : null}
        </div>
        <div
          className="msg__answer"
          dangerouslySetInnerHTML={{ __html: renderMarkdown(message.body) }}
        />
        {checked ? <p className="msg__provenance">{checked}</p> : null}
      </div>
    </div>
  );
}
