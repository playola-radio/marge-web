import { useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import axios from "axios";
import { AlertIcon, SpinnerIcon } from "../../Components/Icons/Icons";
import {
  sendBuildAnswer,
  type BuildAnswer,
  type BuildDetail,
} from "../../Services/FactoryService";
import { formatStarted } from "../../utils/factoryHistory";
import { clearSession } from "../../utils/session";

const MAX_CHARS = 16000;

const SEND_ERRORS: Record<string, string> = {
  not_waiting:
    "The factory says this build isn't waiting for an answer any more.",
  already_pending:
    "An answer is already on its way to the factory. Wait for it to be picked up.",
  invalid_answer: `Write an answer first, up to ${MAX_CHARS.toLocaleString("en-US")} characters.`,
};
const NETWORK_ERROR = "Couldn't send. Try again.";

function ExternalLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      className="build-pr__link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${label}, opens in a new tab`}
    >
      {label}
      <span aria-hidden="true"> ↗</span>
    </a>
  );
}

function AnswerStatus({ answer }: { answer: BuildAnswer }) {
  switch (answer.status) {
    case "sending":
      return <>Sent — waiting for the factory to pick it up</>;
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
      return (
        <>The factory says this build was no longer waiting for an answer</>
      );
    case "no_answer":
      return (
        <>
          The factory hasn&apos;t picked this up in 15 minutes — is it running?
        </>
      );
  }
}

function AnswerList({ answers }: { answers: BuildAnswer[] }) {
  return (
    <ul className="answer-list" aria-label="Your answers">
      {answers.map((answer) => (
        <li key={answer.id} className="answer">
          <p className="answer__meta">
            {`${answer.author.name} · ${formatStarted(answer.sentAt)}`}
          </p>
          <p className="answer__text">{answer.text}</p>
          <p
            className={`answer__status answer__status--${answer.status}`}
            data-testid="answer-status"
          >
            <AnswerStatus answer={answer} />
          </p>
        </li>
      ))}
    </ul>
  );
}

export default function AnswerSection({
  runId,
  live,
  answers,
  onSent,
}: {
  runId: string;
  live: BuildDetail["live"];
  answers: BuildAnswer[];
  onSent: () => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const waiting = answers.some((a) => a.status === "sending");
  const blocked = submitting || waiting;
  const canSend = text.trim().length > 0 && !blocked;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSend) return;
    setSubmitting(true);
    setError(null);
    try {
      await sendBuildAnswer(runId, text.trim());
      setText("");
      onSent();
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
      if (response?.status === 409) onSent();
    } finally {
      setSubmitting(false);
    }
  }

  if (!live?.ownerBlocker && answers.length === 0) return null;

  return (
    <section className="build-page__answers" aria-labelledby="build-answers">
      <h2 id="build-answers" className="build-page__section">
        Your answer
      </h2>
      {live?.ownerBlocker && (
        <form onSubmit={onSubmit} noValidate>
          <label htmlFor="owner-answer" className="visually-hidden">
            Your answer
          </label>
          <textarea
            id="owner-answer"
            className="answer-form__input"
            rows={5}
            maxLength={MAX_CHARS}
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-describedby="owner-answer-note"
            placeholder="Tell the factory how to get past this"
          />
          <p id="owner-answer-note" className="add-form__hint">
            This is committed to git on the pull request&apos;s branch, so never
            paste secrets.
          </p>
          <div className="answer-form__actions">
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
      )}
      {answers.length > 0 && <AnswerList answers={answers} />}
    </section>
  );
}
