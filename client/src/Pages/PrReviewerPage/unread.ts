import type { Thread } from "../../Services/PrReviewerService";

/** thread id → id of the last assistant message the reader has seen. */
export type Seen = Record<string, string>;

const keyOf = (email: string) => `pr-reviewer-unread:${email.toLowerCase()}`;

export function readSeen(email: string): Seen {
  try {
    const raw = localStorage.getItem(keyOf(email));
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const seen: Seen = {};
    for (const [k, v] of Object.entries(value)) {
      if (typeof v === "string") seen[k] = v;
    }
    return seen;
  } catch {
    return {};
  }
}

export function writeSeen(email: string, seen: Seen): void {
  try {
    localStorage.setItem(keyOf(email), JSON.stringify(seen));
  } catch {
    // Storage full or blocked: unread state just doesn't persist.
  }
}

export function latestAnswerId(thread: Thread): string | null {
  for (let i = thread.messages.length - 1; i >= 0; i -= 1) {
    if (thread.messages[i].role === "assistant") return thread.messages[i].id;
  }
  return null;
}

/** An answered thread whose latest answer the reader hasn't seen. */
export function isUnread(thread: Thread, seen: Seen): boolean {
  if (thread.status !== "answered") return false;
  const latest = latestAnswerId(thread);
  return latest !== null && seen[thread.id] !== latest;
}
