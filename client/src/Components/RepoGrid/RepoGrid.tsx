import type { MouseEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { Requirement, WatchedRepo } from "../../Services/FactoryService";
import {
  cellOf,
  checkedLine,
  endLabelOf,
  gridColumns,
  kindOf,
  repoPath,
  type Cell,
} from "../../utils/factoryRepos";
import { repoName } from "../../utils/factoryOverview";
import { CellMark } from "../RepoChecks/CellMark";
import { ChevronRightIcon } from "../Icons/Icons";
import GitHubButton from "./GitHubButton";
import EndLabel from "./EndLabel";

const CELL_WORDS: Record<Cell, string> = {
  met: "met",
  missing: "missing",
  notChecked: "not checked yet",
};

function isPlainClick(event: MouseEvent<HTMLElement>): boolean {
  if (event.button !== 0) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return false;
  }
  if ((event.target as Element).closest("a, button")) return false;
  const selection = window.getSelection();
  return !selection || selection.isCollapsed;
}

export default function RepoGrid({
  requirements,
  repos,
  serverNow,
}: {
  requirements: Requirement[];
  repos: WatchedRepo[];
  serverNow: string;
}) {
  const navigate = useNavigate();
  const columns = gridColumns(requirements.length);

  return (
    <div className="repo-grid">
      <div className="repo-grid__scroll">
        <table
          className="repo-grid__table"
          style={{ minWidth: columns.minWidth }}
        >
          <colgroup>
            <col style={{ width: columns.repo }} />
            {requirements.map((requirement) => (
              <col key={requirement.id} />
            ))}
            <col style={{ width: columns.end }} />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className="repo-grid__repo-head">
                Repo
              </th>
              {requirements.map((requirement) => {
                const isNew = repos.some(
                  (repo) => cellOf(repo, requirement.id) === "notChecked",
                );
                return (
                  <th
                    key={requirement.id}
                    scope="col"
                    className="repo-grid__head"
                  >
                    <span className="repo-grid__head-title">
                      {requirement.title}
                    </span>
                    <span
                      className={`repo-grid__head-kind repo-grid__head-kind--${
                        isNew ? "new" : requirement.scope
                      }`}
                    >
                      {isNew ? "New · not checked" : kindOf(requirement, true)}
                    </span>
                  </th>
                );
              })}
              <th scope="col" className="repo-grid__end-head">
                <span className="visually-hidden">Result</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {repos.map((repo) => {
              const path = repoPath(repo.repo);
              return (
                <tr
                  key={repo.repo}
                  className="repo-grid__row"
                  onClick={(event) => {
                    if (isPlainClick(event)) navigate(path);
                  }}
                >
                  <th scope="row" className="repo-grid__repo">
                    <div className="repo-grid__name-line">
                      <Link to={path} className="repo-grid__name">
                        {repoName(repo.repo)}
                      </Link>
                      <GitHubButton repo={repo.repo} />
                    </div>
                    <p className="repo-grid__checked">
                      {checkedLine(repo, serverNow)}
                    </p>
                  </th>
                  {requirements.map((requirement) => {
                    const cell = cellOf(repo, requirement.id);
                    return (
                      <td key={requirement.id} className="repo-grid__cell">
                        <CellMark
                          cell={cell}
                          size={34}
                          label={`${requirement.title}: ${CELL_WORDS[cell]}`}
                        />
                      </td>
                    );
                  })}
                  <td className="repo-grid__end">
                    <EndLabel label={endLabelOf(repo, requirements)} />
                    <ChevronRightIcon
                      size={18}
                      className="repo-grid__chevron"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Legend />
    </div>
  );
}

export function Legend() {
  return (
    <ul className="repo-legend" aria-label="Legend">
      <li className="repo-legend__item">
        <CellMark cell="met" size={30} />
        Met
      </li>
      <li className="repo-legend__item">
        <CellMark cell="missing" size={30} />
        Missing
      </li>
      <li className="repo-legend__item">
        <CellMark cell="notChecked" size={30} />
        Not checked yet
      </li>
    </ul>
  );
}
