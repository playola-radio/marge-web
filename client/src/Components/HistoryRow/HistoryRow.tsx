import { Link } from "react-router-dom";
import type {
  BuildPullRequest,
  BuildSummary,
} from "../../Services/FactoryService";
import { repoName } from "../../utils/factoryOverview";
import {
  PR_OUTCOME_LABELS,
  formatStarted,
  formatTook,
} from "../../utils/factoryHistory";
import BuildChip from "../BuildChip/BuildChip";

function pillClass(pr: Pick<BuildPullRequest, "outcome">): string {
  return `pill pill--${pr.outcome.replace("_", "-")}`;
}

function PrPill({ pr }: { pr: BuildPullRequest }) {
  const outcome = PR_OUTCOME_LABELS[pr.outcome].toLowerCase();
  if (pr.pullRequest) {
    return (
      <a
        className={`${pillClass(pr)} pill--link`}
        href={pr.pullRequest.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`#${pr.pullRequest.number}, ${outcome}, opens GitHub in a new tab`}
      >
        {`#${pr.pullRequest.number}`}
        <span aria-hidden="true"> ↗</span>
      </a>
    );
  }
  return (
    <span className={pillClass(pr)}>
      {`PR ${pr.position}`}
      <span className="visually-hidden">{`, ${outcome}`}</span>
    </span>
  );
}

/** One build on History: the title's link covers the row, pills sit above it. */
export default function HistoryRow({ build }: { build: BuildSummary }) {
  const repo = repoName(build.repo);
  return (
    <li className="history-row" aria-label={build.title}>
      <div className="history-row__status">
        <BuildChip build={build} />
        <span className="history-row__repo mobile-only">{repo}</span>
      </div>
      <div className="history-row__design">
        <Link
          className="history-row__link"
          to={`/factory/builds/${build.runId}`}
        >
          {build.title}
        </Link>
        <span className="history-row__repo desktop-only">{repo}</span>
      </div>
      <div className="history-row__prs">
        {build.prs.length === 0 ? (
          <span className="history-row__none">—</span>
        ) : (
          build.prs.map((pr) => <PrPill key={pr.position} pr={pr} />)
        )}
      </div>
      <span className="history-row__started">
        {formatStarted(build.startedAt)}
      </span>
      <span className="history-row__took">{formatTook(build)}</span>
    </li>
  );
}
