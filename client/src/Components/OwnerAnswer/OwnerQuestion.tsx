import { useCopy } from "../../hooks/useCopy";
import { renderMarkdown } from "../../Pages/PrReviewerPage/markdownBlocks";
import { withoutPreamble } from "../../utils/ownerQuestion";

/**
 * The factory's full write-up of what it needs, to read here (it scrolls when
 * long) or copy into an assistant. `copyText` is what the button copies.
 */
export default function OwnerQuestion({
  text,
  copyText,
  idPrefix,
  copyLabel,
  className = "",
}: {
  text: string;
  copyText: string;
  /** Keeps the heading's id unique when several share a page. */
  idPrefix: string;
  /** The button's label before anything is copied. */
  copyLabel: string;
  className?: string;
}) {
  const { copy, status, label } = useCopy();
  const headingId = `${idPrefix}-owner-question`;
  return (
    <div
      className={`owner-question ${className}`.trim()}
      role="region"
      aria-labelledby={headingId}
    >
      <div className="owner-question__bar">
        <h3 id={headingId} className="owner-question__title">
          What the factory needs from you
        </h3>
        <button
          type="button"
          className="owner-question__copy"
          onClick={() => copy(copyText)}
        >
          {status === "idle" ? copyLabel : label}
        </button>
      </div>
      <div
        className="owner-question__body"
        data-testid="owner-question"
        tabIndex={0}
        dangerouslySetInnerHTML={{
          __html: renderMarkdown(withoutPreamble(text).text),
        }}
      />
    </div>
  );
}
