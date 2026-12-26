import { useState, type FormEvent, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import axios from "axios";
import {
  sendBuildAnswer,
  type BuildAnswer,
} from "../../Services/FactoryService";
import { ageMs, formatAge } from "../../utils/factoryOverview";
import { clearSession } from "../../utils/session";
import { ExternalLink } from "../ExternalLink/ExternalLink";
import { AlertIcon, ClockAlertIcon, SpinnerIcon } from "../Icons/Icons";

const MAX_CHARS = 16000;

const SEND_ERRORS: Record<string, string> = {
  not_waiting:
    "The factory says this build isn't waiting for an answer any more.",
  already_pending:
    "An answer is already on its way to the factory. Wait for it to be picked up.",
  invalid_answer: `Write an answer first, up to ${MAX_CHARS.toLocaleString("en-US")} characters.`,
};
const NETWORK_ERROR = "Couldn't send. Try again.";

function statusText(answer: BuildAnswer): ReactNode {
  switch (answer.status) {
    case "sending":
      return "Sent — waiting for the factory to pick it up";
    case "committed":
      return (
        <>
          Committed to{" "}
          {answer.branchUrl ? (
            <ExternalLink href={answer.branchUrl} label={answer.branch ?? ""} />
          ) : (
            answer.branch
          )}
          {answer.commitUrl && (
            <>
              {" · "}
              <ExternalLink
                href={answer.commitUrl}
                label={`Commit ${(answer.commitSha ?? "").slice(0, 7)}`}
              />
            </>
          )}
          . The factory retries on its next pass.
        </>
      );
    case "not_waiting":
      return "The factory says this build was no longer waiting for an answer";
    case "no_answer":
      return "The factory hasn't picked this up in 15 minutes — is it running?";
  }
}

export function AnswerStatus({
  answer,
  withIcon = false,
}: {
  answer: BuildAnswer;
  withIcon?: boolean;
}) {
  return (
    <p
      className={`answer__status answer__status--${answer.status}`}
      data-testid="answer-status"
    >
      {withIcon && answer.status === "sending" && (
        <SpinnerIcon size={14} className="answer-card__icon spinner" />
      )}
      {withIcon && answer.status === "no_answer" && (
        <ClockAlertIcon size={14} className="answer-card__icon" />
      )}
      <span>{statusText(answer)}</span>
    </p>
  );
}

/** A sent answer as the factory list shows it, aged against the server's clock. */
export function AnswerCard({
  answer,
  serverNow,
}: {
  answer: BuildAnswer;
  serverNow: string;
}) {
  const ms = ageMs(serverNow, answer.sentAt);
  const age = ms < 60_000 ? "just now" : `${formatAge(ms)} ago`;
  return (
    <div className="answer-card">
      <p className="answer__meta">
        {`Your answer · ${answer.author.name} · ${age}`}
      </p>
      <p className="answer__text">{answer.text}</p>
      <AnswerStatus answer={answer} withIcon />
    </div>
  );
}

/**
 * The box that answers a waiting build. `onSent` reloads the page's data; the
 * form stays in "Sending…" until it settles, so it never flashes back to an
 * empty box first.
 */
export function AnswerForm({
  runId,
  idPrefix,
  onSent,
  waiting = false,
}: {
  runId: string;
  /** Keeps the ids unique when several forms share a page. */
  idPrefix: string;
  onSent: () => void | Promise<void>;
  /** An earlier answer is still on its way, so another can't be sent yet. */
  waiting?: boolean;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blocked = submitting || waiting;
  const canSend = text.trim().length > 0 && !blocked;
  const inputId = `${idPrefix}-answer`;
  const noteId = `${inputId}-note`;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSend) return;
    setSubmitting(true);
    setError(null);
    try {
      await sendBuildAnswer(runId, text.trim());
      await onSent();
      setText("");
    } catch (err) {
      const response = axios.isAxiosError(err) ? err.response : undefined;
      const code = (response?.data as { error?: string } | undefined)?.error;
      if (response?.status === 401) {
        clearSession();
        const page = encodeURIComponent(location.pathname + location.search);
        navigate(`/?redirectTo=${page}`, { replace: true });
        return;
      }
      setError((code && SEND_ERRORS[code]) || NETWORK_ERROR);
      if (response?.status === 409) void onSent();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <label htmlFor={inputId} className="visually-hidden">
        Your answer
      </label>
      <textarea
        id={inputId}
        className="answer-form__input"
        rows={5}
        maxLength={MAX_CHARS}
        value={text}
        onChange={(e) => setText(e.target.value)}
        disabled={submitting}
        aria-describedby={noteId}
        placeholder="Tell the factory how to get past this"
      />
      <div className="answer-form__footer">
        <p id={noteId} className="add-form__hint">
          This is committed to git on the pull request&apos;s branch, so never
          paste secrets.
        </p>
        <button type="submit" className="sun-button" disabled={!canSend}>
          {blocked ? (
            <>
              <SpinnerIcon size={18} className="spinner" />
              Sending…
            </>
          ) : (
            "Send"
          )}
        </button>
      </div>
      {error && (
        <p className="add-form__send-error" role="alert">
          <AlertIcon size={18} className="add-form__error-icon" />
          {error}
        </p>
      )}
    </form>
  );
}
