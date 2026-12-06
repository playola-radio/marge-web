import type {
  Requirement,
  RequirementCheck,
  RepoChecks,
  ReposResponse,
  WatchedRepo,
} from "../Services/FactoryService";
import { ageMs, formatAge } from "./factoryOverview";

export type Cell = "met" | "missing" | "notChecked";

export type CheckItem = {
  requirement: Requirement;
  check: RequirementCheck | null;
};

export type CheckGroups = {
  missing: CheckItem[];
  met: CheckItem[];
  notChecked: CheckItem[];
};

export type EndLabel = {
  kind: "missing" | "notChecked" | "allMet";
  label: string;
};

export type ConnectedRepos = ReposResponse & {
  requirements: Requirement[];
  repos: WatchedRepo[];
};

export type NotConnectedRepos = ReposResponse &
  ({ requirements: null } | { repos: null });

/** A `ReposResponse` (it is assignable to this) split so `isNotConnected` narrows both ways. */
export type ReposData = ConnectedRepos | NotConnectedRepos;

function checkOf(
  checks: RepoChecks,
  requirementId: string,
): RequirementCheck | undefined {
  return checks.checks.find((check) => check.requirementId === requirementId);
}

export function cellOf(checks: RepoChecks, requirementId: string): Cell {
  const check = checkOf(checks, requirementId);
  if (!check) return "notChecked";
  return check.status === "pass" ? "met" : "missing";
}

export function groupChecks(
  checks: RepoChecks,
  requirements: Requirement[],
): CheckGroups {
  const groups: CheckGroups = { missing: [], met: [], notChecked: [] };
  for (const requirement of requirements) {
    const check = checkOf(checks, requirement.id) ?? null;
    const cell = cellOf(checks, requirement.id);
    groups[cell].push({ requirement, check });
  }
  return groups;
}

export function endLabelOf(
  checks: RepoChecks,
  requirements: Requirement[],
): EndLabel {
  const cells = requirements.map((requirement) =>
    cellOf(checks, requirement.id),
  );
  const missing = cells.filter((cell) => cell === "missing").length;
  if (missing > 0) {
    return { kind: "missing", label: `${missing} missing` };
  }
  if (cells.includes("notChecked")) {
    return { kind: "notChecked", label: "Not checked yet" };
  }
  return { kind: "allMet", label: "All met" };
}

export function countLine(
  repos: WatchedRepo[],
  requirements: Requirement[],
): { allMet: number; missing: number; requirements: string } {
  const kinds = repos.map((repo) => endLabelOf(repo, requirements).kind);
  const n = requirements.length;
  return {
    allMet: kinds.filter((kind) => kind === "allMet").length,
    missing: kinds.filter((kind) => kind === "missing").length,
    requirements: n === 1 ? "1 requirement" : `${n} requirements`,
  };
}

export function checkedLine(checks: RepoChecks, serverNow: string): string {
  const when =
    checks.checkedAt === null
      ? "not checked yet"
      : `checked ${formatAge(ageMs(serverNow, checks.checkedAt))} ago`;
  return `base ${checks.base} · ${when}`;
}

export function detailLine(checks: RepoChecks, serverNow: string): string {
  const line = checkedLine(checks, serverNow);
  return checks.checkedAt !== null && checks.baseSha !== null
    ? `${line} at ${checks.baseSha.slice(0, 7)}`
    : line;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function formatDaysAge(ms: number): string {
  if (ms < DAY_MS) return formatAge(ms);
  const days = Math.floor(ms / DAY_MS);
  return days === 1 ? "1 day" : `${days} days`;
}

export function githubUrl(repo: string): string {
  return `https://github.com/${repo}`;
}

export function isNotConnected(data: ReposData): data is NotConnectedRepos {
  return data.requirements === null || data.repos === null;
}

export function repoPath(repo: string): string {
  return `/factory/repos/${repo}`;
}

/** "GitHub · you fix", or for an in-repo requirement "In repo · prompt fixes" ("In repo · prompt" in a grid header). */
export function kindOf(requirement: Requirement, short = false): string {
  if (requirement.scope === "github") return "GitHub · you fix";
  return short ? "In repo · prompt" : "In repo · prompt fixes";
}

/** The content width Repos lays its grid out for (1440 px less the page's padding). */
const GRID_ROOM = 1360;
const MIN_REQUIREMENT_COLUMN = 64;

/**
 * The grid's repo and end column widths and its minimum width. The drawn 340 px and 170 px columns while
 * they leave every requirement 64 px in 1360 px; otherwise 240 px and 160 px (wide enough for "Not checked yet"
 * and the chevron), past which the grid scrolls.
 */
export function gridColumns(requirementCount: number): {
  repo: number;
  end: number;
  minWidth: number;
} {
  const columns = requirementCount * MIN_REQUIREMENT_COLUMN;
  const roomy = 340 + columns + 170 <= GRID_ROOM;
  const repo = roomy ? 340 : 240;
  const end = roomy ? 170 : 160;
  return { repo, end, minWidth: repo + columns + end };
}
