import { z } from "zod";
import type { LoopTool, ToolResult } from "../llm/LlmClient.js";
import {
  clip,
  cleanPath,
  LookupError,
  printable,
  READ_MAX_LINES,
  SEARCH_MAX_MATCHES,
  type RepoLookups,
} from "./lookups.js";

/** The model's tools when answering a question (design 004). */

// Type-only schemas: numbers and lengths are checked by RepoLookups.
const SearchInput = z.object({
  pattern: z.string(),
  path: z.string().optional(),
});
const ReadInput = z.object({
  path: z.string(),
  ref: z.enum(["head", "base"]).optional(),
  start: z.number().optional(),
  end: z.number().optional(),
});
const ListInput = z.object({ path: z.string() });

/** The lookup tools, in the order every request offers them. */
export const LOOKUP_TOOLS: LoopTool[] = [
  {
    name: "search",
    description:
      `Search the repo's files at head (the branch) with git grep, matched per line and case-sensitive. pattern is a ` +
      `POSIX extended regular expression, not PCRE: no \\d, \\w or lookahead; use [0-9] and [[:alnum:]_]. Returns up to ` +
      `${SEARCH_MAX_MATCHES} matches as path:line:text. Give path, a folder or file relative to the repo root, to search only there.`,
    schema: SearchInput,
  },
  {
    name: "read_file",
    description:
      `Read a file's lines, numbered, at most ${READ_MAX_LINES} per call. path is relative to the repo root. ref is "head" ` +
      `(the branch, the default) or "base" (before the change). start and end are line numbers, counted from 1, end ` +
      `included; read around a search match rather than the whole file.`,
    schema: ReadInput,
  },
  {
    name: "list_dir",
    description: `List a folder's files and folders at head. path is relative to the repo root; "" is the root.`,
    schema: ListInput,
  },
];

export const ANSWER_TOOL = "emit_answer";
export const AnswerSchema = z.object({ answer: z.string() });
export type Answer = z.infer<typeof AnswerSchema>;
export const ANSWER_LOOP_TOOL: LoopTool<Answer> = {
  name: ANSWER_TOOL,
  description:
    "Submit your answer to the reviewer's last message, as markdown.",
  schema: AnswerSchema,
};

/** A lookup that ran, as recorded on the answer (`lookups` in ApiContract.md). */
export type Lookup =
  | {
      kind: "read";
      path: string;
      ref: "head" | "base";
      start: number;
      end: number;
    }
  | { kind: "search"; pattern: string; path?: string }
  | { kind: "list"; path: string };

export type LookupCall =
  | {
      kind: "read";
      path: string;
      ref: "head" | "base";
      start?: number;
      end?: number;
    }
  | { kind: "search"; pattern: string; path?: string }
  | { kind: "list"; path: string };

/** The call a tool_use asks for, or null if its input doesn't fit the tool's schema. */
export function parseLookup(name: string, input: unknown): LookupCall | null {
  if (name === "read_file") {
    const r = ReadInput.safeParse(input);
    return r.success
      ? { kind: "read", ...r.data, ref: r.data.ref ?? "head" }
      : null;
  }
  if (name === "search") {
    const r = SearchInput.safeParse(input);
    return r.success ? { kind: "search", ...r.data } : null;
  }
  if (name === "list_dir") {
    const r = ListInput.safeParse(input);
    return r.success ? { kind: "list", ...r.data } : null;
  }
  return null;
}

/** The thread's `activity` line while the call runs. The model wrote these strings: keep them printable and short. */
export function describeLookup(call: LookupCall): string {
  const shown = (s: string, max = 80) => clip(printable(s), max);
  const path = (p: string) => {
    try {
      return cleanPath(p);
    } catch {
      return p;
    }
  };
  if (call.kind === "read")
    return `Reading ${shown(path(call.path))}${call.ref === "base" ? " (base)" : ""}…`;
  if (call.kind === "search")
    return `Searching for \`${shown(call.pattern, 60)}\`${
      call.path && path(call.path) ? ` in ${shown(path(call.path))}` : ""
    }…`;
  const dir = path(call.path);
  return `Listing ${dir ? shown(dir) : "the repo root"}…`;
}

/**
 * Runs the call. It never throws: a lookup that can't be done is an error
 * result for the model. `ran` is what to record on the answer, set only when
 * the lookup worked.
 */
export async function runLookup(
  repo: RepoLookups,
  call: LookupCall,
): Promise<{ result: ToolResult; ran?: Lookup }> {
  try {
    if (call.kind === "read") {
      const r = await repo.readFile(call.path, call.ref, call.start, call.end);
      return {
        result: { content: r.text },
        ran: {
          kind: "read",
          path: r.path,
          ref: call.ref,
          start: r.start,
          end: r.end,
        },
      };
    }
    if (call.kind === "search") {
      const r = await repo.search(call.pattern, call.path);
      return {
        result: { content: r.text },
        ran: {
          kind: "search",
          pattern: call.pattern,
          ...(r.path ? { path: r.path } : {}),
        },
      };
    }
    const r = await repo.listDir(call.path);
    return { result: { content: r.text }, ran: { kind: "list", path: r.path } };
  } catch (err) {
    if (err instanceof LookupError)
      return { result: { content: err.message, isError: true } };
    const message = err instanceof Error ? err.message : String(err);
    return {
      result: { content: `the lookup failed: ${message}`, isError: true },
    };
  }
}
