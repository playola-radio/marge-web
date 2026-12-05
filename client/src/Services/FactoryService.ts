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
};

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
    }
  | { catalog: null; snapshot: null; receivedAt: null; serverNow: string };

const serverBaseUrl = import.meta.env.VITE_SERVER_BASE_URL;

export async function fetchFactorySnapshot(): Promise<SnapshotResponse> {
  const { data } = await axios.get<SnapshotResponse>(
    `${serverBaseUrl}/v1/factory/snapshot`,
    { headers: { Authorization: "Bearer " + readToken() }, timeout: 15_000 },
  );
  return data;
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
  live: { label: string; role: string; reason: string } | null;
  prs: (BuildPullRequest & { searchUrl: string | null })[];
};

export type BuildResponse = {
  build: BuildDetail;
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
  return data;
}
