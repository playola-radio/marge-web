// Owner answers: what the list's and the build page's answer form sends, waiting in one
// kv_store row until the factory commits it and reports back in a push.

import type { KV } from "../kv/index.js";
import type { AnswerResult } from "../factorySync/index.js";

export const OWNER_ANSWERS_KEY = "factory:owner_answers";
const ANSWERS_TTL_SECONDS = 7 * 24 * 60 * 60;
const MAX_ANSWERS = 20;
export const NO_ANSWER_MS = 15 * 60 * 1000;
export const MAX_ANSWER_CHARS = 16000;

export interface OwnerAnswer {
  id: string;
  runId: string;
  repo: string;
  design: string;
  pr: number;
  text: string;
  author: { name: string; email: string };
  sentAt: string;
  result: Omit<AnswerResult, "id"> | null;
}

type AnswerStatus = "sending" | "no_answer" | "committed" | "not_waiting";

/** What the factory list and the build page show of one answer. */
export interface AnswerView {
  id: string;
  text: string;
  author: { name: string; email: string };
  sentAt: string;
  status: AnswerStatus;
  branch: string | null;
  commitSha: string | null;
  committedAt: string | null;
  branchUrl: string | null;
  commitUrl: string | null;
}

/** An answer as the sync reply hands it to the factory. */
type WaitingAnswer = Omit<OwnerAnswer, "repo" | "result">;

/** The stored answers, newest first, less any sent more than 7 days before `now`. */
export async function readAnswers(kv: KV, now: number): Promise<OwnerAnswer[]> {
  const row = await kv.get(OWNER_ANSWERS_KEY);
  if (!row) return [];
  const answers = JSON.parse(row) as OwnerAnswer[];
  return answers.filter(
    (a) => now - Date.parse(a.sentAt) <= ANSWERS_TTL_SECONDS * 1000,
  );
}

export async function writeAnswers(
  kv: KV,
  answers: OwnerAnswer[],
): Promise<void> {
  await kv.put(
    OWNER_ANSWERS_KEY,
    JSON.stringify(answers.slice(0, MAX_ANSWERS)),
    ANSWERS_TTL_SECONDS,
  );
}

export function statusOf(answer: OwnerAnswer, now: number): AnswerStatus {
  if (answer.result) return answer.result.outcome;
  return now - Date.parse(answer.sentAt) >= NO_ANSWER_MS
    ? "no_answer"
    : "sending";
}

/**
 * Writes each result onto its answer, however late. An id with no answer, or
 * whose answer already has a result, is skipped: the first result stands.
 * Returns whether any answer changed.
 */
export function applyAnswerResults(
  answers: OwnerAnswer[],
  results: AnswerResult[],
): boolean {
  let changed = false;
  for (const { id, ...result } of results) {
    const answer = answers.find((a) => a.id === id);
    if (!answer || answer.result) continue;
    answer.result = result;
    changed = true;
  }
  return changed;
}

/** The answers the factory still has to pick up, oldest first. */
export function waitingAnswers(
  answers: OwnerAnswer[],
  now: number,
): WaitingAnswer[] {
  return answers
    .filter((a) => statusOf(a, now) === "sending")
    .sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt))
    .map(({ id, runId, design, pr, text, author, sentAt }) => ({
      id,
      runId,
      design,
      pr,
      text,
      author,
      sentAt,
    }));
}

export function viewOf(answer: OwnerAnswer, now: number): AnswerView {
  const { id, text, author, sentAt, repo, result } = answer;
  const branch = result?.branch ?? null;
  const commitSha = result?.commitSha ?? null;
  return {
    id,
    text,
    author,
    sentAt,
    status: statusOf(answer, now),
    branch,
    commitSha,
    committedAt: result?.committedAt ?? null,
    branchUrl: branch && `https://github.com/${repo}/tree/${branch}`,
    commitUrl: commitSha && `https://github.com/${repo}/commit/${commitSha}`,
  };
}

/** Each run's latest-sent answer, keyed by run id; a run with none gets no key. */
export function newestAnswers(
  answers: OwnerAnswer[],
  runIds: Set<string>,
  now: number,
): Record<string, AnswerView> {
  const newest = new Map<string, OwnerAnswer>();
  for (const answer of answers) {
    if (!runIds.has(answer.runId)) continue;
    const known = newest.get(answer.runId);
    if (!known || Date.parse(answer.sentAt) > Date.parse(known.sentAt)) {
      newest.set(answer.runId, answer);
    }
  }
  return Object.fromEntries(
    [...newest].map(([runId, answer]) => [runId, viewOf(answer, now)]),
  );
}
