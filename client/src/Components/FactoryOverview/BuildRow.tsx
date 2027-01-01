import { Link } from "react-router-dom";
import type {
  BuildAnswer,
  FactoryBuild,
  FactoryCatalog,
} from "../../Services/FactoryService";
import {
  ageMs,
  formatAge,
  repoName,
  roleClass,
  statusOf,
} from "../../utils/factoryOverview";
import { decisionPrompt, withoutPreamble } from "../../utils/ownerQuestion";
import { AnswerCard, AnswerForm } from "../OwnerAnswer/OwnerAnswer";
import OwnerQuestion from "../OwnerAnswer/OwnerQuestion";

const EDGE_ROLES = ["attention", "failure", "quiet"];
const HOUR_MS = 60 * 60 * 1000;

type Props = {
  build: FactoryBuild;
  catalog: FactoryCatalog;
  serverNow: string;
  outOfDate: boolean;
  /** The newest answer sent to this build, if it is waiting for one. */
  answer: BuildAnswer | undefined;
  /** Reloads the list; settles once the new list is showing. */
  onSent: () => Promise<void>;
};

function stageClass(index: number, current: number, complete: boolean) {
  if (complete) return "stage stage--done";
  if (index < current) return "stage stage--passed";
  if (index === current) return "stage stage--current";
  return "stage stage--upcoming";
}

export default function BuildRow({
  build,
  catalog,
  serverNow,
  outOfDate,
  answer,
  onSent,
}: Props) {
  const status = statusOf(catalog, build.status);
  const role = roleClass(status.role);
  const complete = status.role === "complete";
  const moving = status.role === "active" && !outOfDate;
  const newsAge = ageMs(serverNow, build.lastEventAt);
  const chipText =
    status.role === "quiet" && newsAge >= HOUR_MS
      ? `${status.label} ${Math.floor(newsAge / HOUR_MS)} h`
      : status.label;
  const title = `${build.designNumber} ${build.designName}`;
  const prText = `PR ${build.pr.position} of ${build.pr.total}`;
  const showLink = status.role === "attention" && build.pr.number !== null;

  // An answer the factory has dealt with (committed, or no longer waited for)
  // says nothing about what the build is asking now, so only these two show.
  const sending = answer?.status === "sending";
  const showCard = sending || answer?.status === "no_answer";
  const asking = build.ownerBlocker && !complete ? build.ownerBlocker : null;
  // The write-up opens with the reason in full, which the factory cuts short
  // here, so a row showing it keeps only the mobile stage line above.
  const writeUp = asking?.question ?? null;

  const className = [
    "build-row",
    role,
    EDGE_ROLES.includes(status.role) ? "build-row--edge" : "",
    moving ? "build-row--moving" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <li className={className} aria-label={title}>
      <div className="build-row__status">
        <span className={`chip ${role}`}>
          {moving && <span className="chip__dot" aria-hidden="true" />}
          {chipText}
        </span>
        <span className="build-row__repo mobile-only">
          {repoName(build.repo)}
        </span>
      </div>
      <div className="build-row__design">
        <span className="build-row__title">
          <Link
            className="build-row__link"
            to={`/factory/builds/${build.runId}`}
          >
            {title}
          </Link>
        </span>
        <span className="build-row__meta desktop-only">
          {`${repoName(build.repo)} · ${prText}`}
        </span>
      </div>
      <div className="build-row__stage">
        <ol className="stage-track">
          {build.stages.map((stage, index) => {
            const current = !complete && index === build.currentStage;
            return (
              <li
                key={index}
                className={stageClass(index, build.currentStage, complete)}
                aria-current={current ? "step" : undefined}
              >
                <span className="stage__bar" aria-hidden="true" />
                <span className="stage__label desktop-only">{stage}</span>
              </li>
            );
          })}
        </ol>
        <p className="build-row__reason">
          <span className="mobile-only">
            {`${build.stages[build.currentStage]} · ${prText}${writeUp ? "" : " — "}`}
          </span>
          {!writeUp && withoutPreamble(build.reason).text}
        </p>
      </div>
      {asking && (
        <div className="build-row__answer">
          {writeUp && (
            <OwnerQuestion
              text={writeUp}
              copyText={decisionPrompt(build)}
              idPrefix={build.runId}
              copyLabel="Copy prompt"
              className="owner-question--row"
            />
          )}
          {showCard && <AnswerCard answer={answer} serverNow={serverNow} />}
          {!sending && (
            <AnswerForm
              runId={build.runId}
              idPrefix={build.runId}
              onSent={onSent}
            />
          )}
        </div>
      )}
      <div className="build-row__news">{`${formatAge(newsAge)} ago`}</div>
      {showLink && (
        <div className="build-row__action">
          <Link
            className="open-pr"
            to={`/pr-reviewer/${build.repo}/pulls/${build.pr.number}`}
          >
            {`Open PR #${build.pr.number}`}
          </Link>
        </div>
      )}
    </li>
  );
}
