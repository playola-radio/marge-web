import {
  AnswerForm,
  AnswerStatus,
} from "../../Components/OwnerAnswer/OwnerAnswer";
import { useCopy } from "../../hooks/useCopy";
import type { BuildAnswer, BuildDetail } from "../../Services/FactoryService";
import { formatStarted } from "../../utils/factoryHistory";
import { renderMarkdown } from "../PrReviewerPage/markdownBlocks";

const COPY_LABELS = {
  idle: "Copy all",
  copied: "Copied",
  failed: "Couldn't copy",
} as const;

/** The factory's full write-up of what it needs, to read here or paste into an assistant. */
function Question({ text }: { text: string }) {
  const { copy, status } = useCopy();
  return (
    <div
      className="owner-question"
      role="region"
      aria-labelledby="owner-question"
    >
      <div className="owner-question__bar">
        <h3 id="owner-question" className="owner-question__title">
          What the factory needs from you
        </h3>
        <button
          type="button"
          className="owner-question__copy"
          onClick={() => copy(text)}
        >
          {COPY_LABELS[status]}
        </button>
      </div>
      <div
        className="owner-question__body"
        data-testid="owner-question"
        dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }}
      />
    </div>
  );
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
          <AnswerStatus answer={answer} />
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
  onSent: () => void | Promise<void>;
}) {
  if (!live?.ownerBlocker && answers.length === 0) return null;

  return (
    <section className="build-page__answers" aria-labelledby="build-answers">
      <h2 id="build-answers" className="build-page__section">
        Your answer
      </h2>
      {live?.ownerBlocker?.question && (
        <Question text={live.ownerBlocker.question} />
      )}
      {live?.ownerBlocker && (
        <AnswerForm
          runId={runId}
          idPrefix="owner"
          onSent={onSent}
          waiting={answers.some((a) => a.status === "sending")}
        />
      )}
      {answers.length > 0 && <AnswerList answers={answers} />}
    </section>
  );
}
