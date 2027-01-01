import {
  AnswerForm,
  AnswerStatus,
} from "../../Components/OwnerAnswer/OwnerAnswer";
import OwnerQuestion from "../../Components/OwnerAnswer/OwnerQuestion";
import type { BuildAnswer, BuildDetail } from "../../Services/FactoryService";
import { formatStarted } from "../../utils/factoryHistory";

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
        <OwnerQuestion
          text={live.ownerBlocker.question}
          copyText={live.ownerBlocker.question}
          idPrefix="owner"
          copyLabel="Copy all"
        />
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
