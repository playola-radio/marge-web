// Add requests: what the Add repo form sends, waiting in one kv_store row until
// the factory answers in a push (ApiContract.md "The stored requests").

import type { KV } from "../kv/index.js";
import { isRepoPart, type OnboardResult } from "../factorySync/index.js";

export const ONBOARD_REQUESTS_KEY = "factory:onboard_requests";
export const REQUESTS_TTL_SECONDS = 7 * 24 * 60 * 60;
export const MAX_REQUESTS = 20;
export const NO_ANSWER_MS = 15 * 60 * 1000;

export interface OnboardRequest {
  id: string;
  repo: string;
  greptileInstalled: boolean;
  sentAt: string;
  result: Omit<OnboardResult, "id"> | null;
}

export type CheckOutcome = "checking" | "no_answer" | OnboardResult["outcome"];

export type WaitingRequest = Omit<OnboardRequest, "result">;

/** The stored requests, newest first, less any sent more than 7 days before `now`. */
export async function readRequests(
  kv: KV,
  now: number,
): Promise<OnboardRequest[]> {
  const row = await kv.get(ONBOARD_REQUESTS_KEY);
  if (!row) return [];
  const requests = JSON.parse(row) as OnboardRequest[];
  return requests.filter(
    (r) => now - Date.parse(r.sentAt) <= REQUESTS_TTL_SECONDS * 1000,
  );
}

export async function writeRequests(
  kv: KV,
  requests: OnboardRequest[],
): Promise<void> {
  await kv.put(
    ONBOARD_REQUESTS_KEY,
    JSON.stringify(requests.slice(0, MAX_REQUESTS)),
    REQUESTS_TTL_SECONDS,
  );
}

const GITHUB_PREFIX = /^(https?:\/\/)?(www\.)?github\.com\//i;

/**
 * The repo a user typed, as `owner/name`, or `null` when it isn't one. Takes a
 * GitHub address (any further path, query or fragment dropped) or a bare
 * `owner/name`, each with an optional trailing `/` or `.git`.
 */
export function parseRepoAddress(address: unknown): string | null {
  if (typeof address !== "string") return null;
  const trimmed = address.trim();
  let owner: string | undefined;
  let name: string | undefined;
  if (GITHUB_PREFIX.test(trimmed)) {
    const path = trimmed.replace(GITHUB_PREFIX, "").split(/[?#]/)[0];
    [owner, name] = path.split("/");
  } else {
    const parts = trimmed
      .replace(/\/$/, "")
      .replace(/\.git$/, "")
      .split("/");
    if (parts.length !== 2) return null;
    [owner, name] = parts;
  }
  name = name?.replace(/\.git$/, "");
  if (!owner || !name || !isRepoPart(owner) || !isRepoPart(name)) return null;
  return `${owner}/${name}`;
}

export function outcomeOf(request: OnboardRequest, now: number): CheckOutcome {
  if (request.result) return request.result.outcome;
  return now - Date.parse(request.sentAt) >= NO_ANSWER_MS
    ? "no_answer"
    : "checking";
}

/** How many requirements a repo that wasn't added is missing. */
export function missingOf(request: OnboardRequest): number {
  if (request.result?.outcome !== "not_added") return 0;
  return request.result.checks.filter((c) => c.status === "fail").length;
}

/**
 * Writes each answer onto its request, however late. An id with no request, or
 * whose request is already answered, is skipped: the first answer stands.
 * Returns whether any request changed.
 */
export function applyAnswers(
  requests: OnboardRequest[],
  results: OnboardResult[],
): boolean {
  let changed = false;
  for (const { id, ...result } of results) {
    const request = requests.find((r) => r.id === id);
    if (!request || request.result) continue;
    request.result = result;
    changed = true;
  }
  return changed;
}

/** The requests the factory still has to answer, oldest first. */
export function waitingRequests(
  requests: OnboardRequest[],
  now: number,
): WaitingRequest[] {
  return requests
    .filter((r) => outcomeOf(r, now) === "checking")
    .sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt))
    .map(({ id, repo, greptileInstalled, sentAt }) => ({
      id,
      repo,
      greptileInstalled,
      sentAt,
    }));
}

/** A request for `repo` (any case) the factory may still answer. */
export function findWaiting(
  requests: OnboardRequest[],
  repo: string,
  now: number,
): OnboardRequest | undefined {
  const wanted = repo.toLowerCase();
  return requests.find(
    (r) => r.repo.toLowerCase() === wanted && outcomeOf(r, now) === "checking",
  );
}
