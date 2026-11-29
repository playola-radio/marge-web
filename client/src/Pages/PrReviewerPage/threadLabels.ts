import { isWaiting } from "./useThreads";
import type {
  Lookup,
  Thread,
  ThreadAnchor,
} from "../../Services/PrReviewerService";

type LinesAnchor = Extract<ThreadAnchor, { kind: "lines" }>;

export const basename = (path: string) => path.split("/").pop() || path;

/** "index.ts:37–38" or "index.ts:28" (a single line written once). */
export function linesRef(a: LinesAnchor): string {
  const range = a.start === a.end ? `${a.start}` : `${a.start}–${a.end}`;
  return `${basename(a.path)}:${range}`;
}

/** "index.ts:37–38 · new": the side is always named. */
export function linesLabel(a: LinesAnchor): string {
  return `${linesRef(a)} · ${a.side}`;
}

/** The anchor as a thread's header names it. */
export function anchorLabel(thread: Thread): string {
  const a = thread.anchor;
  if (a.kind === "lines") return linesLabel(a);
  if (a.kind === "chapter") return `Chapter ${thread.chapterNumber ?? "?"}`;
  return "The whole PR";
}

/** The side panel's title. */
export function panelTitle(thread: Thread): string {
  const a = thread.anchor;
  if (a.kind === "lines") {
    return thread.chapterNumber !== null
      ? `About ${linesRef(a)} · chapter ${thread.chapterNumber}`
      : `About ${linesRef(a)}`;
  }
  if (a.kind === "chapter")
    return `About chapter ${thread.chapterNumber ?? "?"}`;
  return "About the whole PR";
}

export function firstQuestion(thread: Thread): string {
  const body = thread.messages.find((m) => m.role === "user")?.body ?? "";
  return (
    body
      .split("\n")
      .find((l) => l.trim())
      ?.trim() ?? ""
  );
}

function readLabel(l: Extract<Lookup, { kind: "read" }>): string {
  const where =
    l.start === 0
      ? l.path
      : l.start === l.end
        ? `${l.path}:${l.start}`
        : `${l.path}:${l.start}–${l.end}`;
  return l.ref === "base" ? `${where} (base)` : where;
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** "Checked retry.ts:10–48 · 2 searches", or null when nothing was looked up. */
export function provenance(lookups: Lookup[] | null): string | null {
  if (!lookups || lookups.length === 0) return null;
  const reads = lookups.filter(
    (l): l is Extract<Lookup, { kind: "read" }> => l.kind === "read",
  );
  const searches = lookups.filter((l) => l.kind === "search").length;
  const lists = lookups.filter((l) => l.kind === "list").length;
  const parts = reads.slice(0, 3).map(readLabel);
  if (reads.length > 3) parts.push(`+${reads.length - 3} more`);
  if (searches) parts.push(plural(searches, "search", "searches"));
  if (lists) parts.push(plural(lists, "folder", "folders"));
  return `Checked ${parts.join(" · ")}`;
}

/** "14s" or "1m 5s", from the question's time to the answer's. */
export function duration(from: string, to: string): string | null {
  const ms = Date.parse(to) - Date.parse(from);
  if (!Number.isFinite(ms) || ms < 0) return null;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** The marker's status word. */
export function statusWord(thread: Thread, unread: boolean): string {
  if (unread) return "Answer ready";
  if (thread.resolved) return "Resolved";
  if (isWaiting(thread)) return "Asking…";
  if (thread.status === "failed") return "Couldn't answer";
  return "Answered";
}
