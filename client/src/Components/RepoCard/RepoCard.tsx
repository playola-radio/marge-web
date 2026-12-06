import { Link } from "react-router-dom";
import type { Requirement, WatchedRepo } from "../../Services/FactoryService";
import {
  cellOf,
  checkedLine,
  groupChecks,
  repoPath,
} from "../../utils/factoryRepos";
import { repoName } from "../../utils/factoryOverview";
import { ChevronRightIcon } from "../Icons/Icons";
import GitHubButton from "../RepoGrid/GitHubButton";

/** A repo on a phone: the whole card opens it, "GitHub ↗" opens GitHub. */
export default function RepoCard({
  repo,
  requirements,
  serverNow,
}: {
  repo: WatchedRepo;
  requirements: Requirement[];
  serverNow: string;
}) {
  const groups = groupChecks(repo, requirements);
  const met = groups.met.length;
  const total = requirements.length;
  const titles = (items: typeof groups.missing) =>
    items.map((item) => item.requirement.title).join(", ");

  return (
    <li className="repo-card">
      <div className="repo-card__top">
        <Link to={repoPath(repo.repo)} className="repo-card__name">
          {repoName(repo.repo)}
        </Link>
        <GitHubButton repo={repo.repo} className="repo-card__github" />
        <ChevronRightIcon size={18} className="repo-card__chevron" />
      </div>
      <div className="repo-card__progress">
        <span
          className={`repo-card__met${met === total ? " repo-card__met--all" : ""}`}
        >
          {`${met} of ${total} met`}
        </span>
        <span className="segments" aria-hidden="true">
          {requirements.map((requirement) => (
            <span
              key={requirement.id}
              className={`segments__segment segments__segment--${cellOf(repo, requirement.id)}`}
            />
          ))}
        </span>
      </div>
      {groups.missing.length > 0 ? (
        <p className="repo-card__missing">{`Missing: ${titles(groups.missing)}`}</p>
      ) : null}
      {groups.notChecked.length > 0 ? (
        <p className="repo-card__unchecked">
          {`Not checked yet: ${titles(groups.notChecked)}`}
        </p>
      ) : null}
      <p className="repo-card__checked">{checkedLine(repo, serverNow)}</p>
    </li>
  );
}
