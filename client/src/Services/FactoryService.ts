import axios from "axios";
import { readToken } from "../utils/session";

export type CatalogStatus = {
  key: string;
  label: string;
  shortLabel: string;
  role: string;
};

export type FactoryCatalog = { statuses: CatalogStatus[] };

export type FactoryBuild = {
  runId: string;
  repo: string;
  designNumber: string;
  designName: string;
  status: string;
  stages: string[];
  currentStage: number;
  reason: string;
  pr: {
    position: number;
    total: number;
    number: number | null;
    url: string | null;
  };
  lastEventAt: string;
  /** Set while the build is stopped on a question for the owner. */
  ownerBlocker?: OwnerBlocker;
};

/** What the build is stopped on; `question` is the factory's full write-up, in Markdown. */
export type OwnerBlocker = { design: string; pr: number; question?: string };

export type FactorySnapshot = {
  builds: FactoryBuild[];
  counts: { upNext: number; planNotFinished: number; done: number };
};

export type SnapshotResponse =
  | {
      catalog: FactoryCatalog;
      snapshot: FactorySnapshot;
      receivedAt: string;
      serverNow: string;
      /** Each waiting build's newest answer, by run id. */
      answers: Record<string, BuildAnswer>;
    }
  | {
      catalog: null;
      snapshot: null;
      receivedAt: null;
      serverNow: string;
      answers: Record<string, BuildAnswer>;
    };

const serverBaseUrl = import.meta.env.VITE_SERVER_BASE_URL;

export async function fetchFactorySnapshot(): Promise<SnapshotResponse> {
  const { data } = await axios.get<SnapshotResponse>(
    `${serverBaseUrl}/v1/factory/snapshot`,
    { headers: { Authorization: "Bearer " + readToken() }, timeout: 15_000 },
  );
  return { ...data, answers: data.answers ?? {} };
}

export type PullRequestOutcome = "merged" | "closed" | "opened" | "not_opened";

export type BuildPullRequest = {
  position: number;
  outcome: PullRequestOutcome;
  pullRequest: { number: number; url: string } | null;
};

export type BuildSummary = {
  runId: string;
  repo: string;
  title: string;
  outcome: "finished" | "abandoned" | null;
  live: { label: string; role: string } | null;
  startedAt: string;
  lastEventAt: string;
  prs: BuildPullRequest[];
};

export type BuildsResponse = {
  inFlight: BuildSummary[];
  ended: BuildSummary[];
  truncated: boolean;
  snapshotReceivedAt: string | null;
  serverNow: string;
};

export type BuildEvent = {
  id: string;
  at: string;
  pr: number | null;
  type: string;
};

export type BuildDetail = Omit<BuildSummary, "live" | "prs"> & {
  live: {
    label: string;
    role: string;
    reason: string;
    ownerBlocker: OwnerBlocker | null;
  } | null;
  prs: (BuildPullRequest & { searchUrl: string | null })[];
};

export type BuildAnswer = {
  id: string;
  text: string;
  author: { name: string };
  sentAt: string;
  status: "sending" | "no_answer" | "committed" | "not_waiting";
  branch: string | null;
  commitSha: string | null;
  branchUrl: string | null;
  commitUrl: string | null;
};

export type BuildResponse = {
  build: BuildDetail;
  answers: BuildAnswer[];
  events: BuildEvent[];
  snapshotReceivedAt: string | null;
  serverNow: string;
};

export async function fetchBuilds(): Promise<BuildsResponse> {
  const { data } = await axios.get<BuildsResponse>(
    `${serverBaseUrl}/v1/factory/builds`,
    { headers: { Authorization: "Bearer " + readToken() }, timeout: 15_000 },
  );
  return data;
}

export async function fetchBuild(runId: string): Promise<BuildResponse> {
  const { data } = await axios.get<BuildResponse>(
    `${serverBaseUrl}/v1/factory/builds/${encodeURIComponent(runId)}`,
    { headers: { Authorization: "Bearer " + readToken() }, timeout: 15_000 },
  );
  return { ...data, answers: data.answers ?? [] };
}

/** Hands the owner's answer to a waiting build; the factory picks it up on its next sync. */
export async function sendBuildAnswer(
  runId: string,
  text: string,
): Promise<void> {
  await axios.post(
    `${serverBaseUrl}/v1/factory/builds/${encodeURIComponent(runId)}/answers`,
    { text },
    { headers: { Authorization: "Bearer " + readToken() }, timeout: 15_000 },
  );
}

export type Requirement = {
  id: string;
  title: string;
  description: string;
  scope: "repo" | "github";
};

export type RequirementStep = {
  title: string;
  text: string;
  linkLabel: string;
  url: string;
};

export type RequirementCheck = {
  requirementId: string;
  status: "pass" | "fail";
  detail: string | null;
  step: RequirementStep | null;
};

export type RepoChecks = {
  base: string;
  baseSha: string | null;
  checkedAt: string | null;
  checks: RequirementCheck[];
  fixPrompt: string | null;
};

export type WatchedRepo = RepoChecks & { repo: string };

export type CheckOutcome =
  | "checking"
  | "not_added"
  | "added"
  | "cannot_open"
  | "no_answer";

export type RecentCheck = {
  id: string;
  repo: string;
  sentAt: string;
  outcome: CheckOutcome;
  missing: number;
};

export type ReposResponse = {
  requirements: Requirement[] | null;
  repos: WatchedRepo[] | null;
  recentChecks: RecentCheck[];
  receivedAt: string | null;
  serverNow: string;
};

export type RepoCheck = {
  id: string;
  repo: string;
  greptileInstalled: boolean;
  sentAt: string;
  outcome: CheckOutcome;
  result: RepoChecks | null;
};

export type RepoCheckResponse = {
  check: RepoCheck;
  requirements: Requirement[] | null;
  receivedAt: string | null;
  serverNow: string;
};

export async function fetchRepos(): Promise<ReposResponse> {
  const { data } = await axios.get<ReposResponse>(
    `${serverBaseUrl}/v1/factory/repos`,
    { headers: { Authorization: "Bearer " + readToken() }, timeout: 15_000 },
  );
  return data;
}

/**
 * Asks the factory to check a repo. A `201` (a new check) and a `200` (one
 * already waiting for that repo) both go to the check's page.
 */
export async function createRepoCheck(body: {
  address: string;
  greptileInstalled: boolean;
}): Promise<RepoCheck> {
  const { data } = await axios.post<RepoCheckResponse>(
    `${serverBaseUrl}/v1/factory/repo-checks`,
    body,
    { headers: { Authorization: "Bearer " + readToken() }, timeout: 15_000 },
  );
  return data.check;
}

export async function fetchRepoCheck(id: string): Promise<RepoCheckResponse> {
  const { data } = await axios.get<RepoCheckResponse>(
    `${serverBaseUrl}/v1/factory/repo-checks/${encodeURIComponent(id)}`,
    { headers: { Authorization: "Bearer " + readToken() }, timeout: 15_000 },
  );
  return data;
}
