import { useEffect, useRef, useState } from "react";
import type { AskResult } from "./useThreads";

const MAX_QUESTION = 4_000;

const TOO_MANY =
  "You already have 3 questions being answered. Ask this once one of them finishes — your text stays here.";
const FAILED = "Couldn't send your question. Please try again.";

/**
 * The one ask box (design 004): a new question's composer, the rail's
 * compact box, and a thread's follow-up or Ask again box.
 */
export default function Composer({
  placeholder,
  label,
  initial = "",
  hint,
  submitLabel = "Ask",
  compact = false,
  disabled = false,
  autoFocus = false,
  onSubmit,
  onCancel,
  onChange,
  inputRef,
}: {
  placeholder: string;
  /** The text box's accessible name; the placeholder by default. */
  label?: string;
  initial?: string;
  hint?: string;
  submitLabel?: string;
  /** The rail box: no buttons, just the box and its shortcut hint. */
  compact?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  onSubmit: (text: string) => Promise<AskResult>;
  /** New-question composers only: shows Cancel and makes Esc cancel. */
  onCancel?: () => void;
  onChange?: (text: string) => void;
  inputRef?: React.Ref<HTMLTextAreaElement>;
}) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const trimmed = text.trim();
  const over = text.length > MAX_QUESTION;
  const canSend = !disabled && !busy && trimmed.length > 0 && !over;

  const send = async () => {
    if (!canSend) return;
    const sent = text;
    setBusy(true);
    setError(null);
    const result = await onSubmit(trimmed);
    if (!mounted.current) return;
    setBusy(false);
    // Clear only what was sent: text typed while it was sending stays.
    if (result.kind === "ok") setText((now) => (now === sent ? "" : now));
    else setError(result.kind === "too_many" ? TOO_MANY : FAILED);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void send();
      return;
    }
    if (e.key === "Escape" && onCancel) {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    }
  };

  return (
    <div className={`composer${compact ? " composer--compact" : ""}`}>
      <textarea
        ref={inputRef}
        className="composer__input"
        aria-label={label ?? placeholder}
        placeholder={placeholder}
        value={text}
        disabled={disabled}
        autoFocus={autoFocus}
        rows={3}
        onChange={(e) => {
          setText(e.target.value);
          onChange?.(e.target.value);
        }}
        onKeyDown={onKeyDown}
      />
      {over ? (
        <p className="composer__count" role="status">
          {text.length.toLocaleString("en-US")} / 4,000
        </p>
      ) : null}
      {error ? (
        <p className="composer__error" role="alert">
          {error}
        </p>
      ) : null}
      {compact ? (
        <p className="composer__hint">⌘↵ to ask · / to focus</p>
      ) : (
        <div className="composer__foot">
          {hint ? <span className="composer__hint">{hint}</span> : <span />}
          <span className="composer__buttons">
            {onCancel ? (
              <button type="button" className="prr-button" onClick={onCancel}>
                Cancel
              </button>
            ) : null}
            <button
              type="button"
              className="prr-button composer__ask"
              disabled={!canSend}
              onClick={() => void send()}
            >
              {submitLabel}
              <span aria-hidden="true"> ⌘↵</span>
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
