import type { ZodType } from "zod";

/**
 * The LLM behind the pipeline's three model stages (D6). One `structured()`
 * call is exactly one request: it returns the schema-validated output or a
 * validation failure for the caller to act on. Retrying with the validation
 * error, and the deterministic fallback after it, belong to the pipeline.
 */

export type LlmStage = "outline" | "write" | "summarize";

export interface StructuredRequest<T> {
  stage: LlmStage;
  system: string;
  user: string;
  schema: ZodType<T>;
  /** The stage's canonical input, for clients that answer from it (the fake). */
  input: unknown;
}

export type StructuredResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

/** A tool the model may call in a tool loop. */
export interface LoopTool<T = unknown> {
  name: string;
  description: string;
  schema: ZodType<T>;
}

/** One text block of the loop's first user message; `cache` marks it for prompt caching. */
export interface UserBlock {
  text: string;
  cache?: boolean;
}

/** What a lookup tool returns to the model. */
export interface ToolResult {
  content: string;
  isError?: boolean;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
}

/**
 * A question answered with lookups (design 004): the model may call the
 * lookup tools, whose results go back to it, until it calls `answerTool`.
 */
export interface ToolLoopRequest<T> {
  system: string;
  user: UserBlock[];
  lookupTools: LoopTool[];
  answerTool: LoopTool<T>;
  /** Runs one lookup; may throw (e.g. a lost lease), which ends the loop. */
  runTool(name: string, input: unknown): Promise<ToolResult>;
  maxLookups?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  /** Called after every model response with the totals so far, so a loop that throws still reports what it spent. */
  onTurn?(turns: number, usage: TokenUsage): void;
}

export type ToolLoopResult<T> =
  | { ok: true; value: T; turns: number; usage: TokenUsage }
  | {
      ok: false;
      /** The model's final text, when it answered without the answer tool. */
      text: string;
      error: string;
      stopReason: string | null;
      turns: number;
      usage: TokenUsage;
    };

export interface LlmClient {
  readonly model: string;
  readonly effort: string;
  structured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>>;
  toolLoop<T>(req: ToolLoopRequest<T>): Promise<ToolLoopResult<T>>;
}

/** Why a request failed, when a caller acts on it. */
export type LlmRequestErrorCode = "timeout" | "prompt_too_long";

/** A network, auth or API failure: it aborts the attempt and never falls back. */
export class LlmRequestError extends Error {
  readonly code?: LlmRequestErrorCode;
  constructor(message: string, code?: LlmRequestErrorCode) {
    super(message);
    this.name = "LlmRequestError";
    this.code = code;
  }
}

export function toolName(stage: LlmStage): string {
  return `emit_${stage}`;
}

/** zod issues as one readable line, for the retry prompt and the QA trail. */
export function describeIssues(error: {
  issues: { path: PropertyKey[]; message: string }[];
}): string {
  return error.issues
    .map(
      (i) =>
        `${i.path.length ? i.path.map(String).join(".") : "(root)"}: ${i.message}`,
    )
    .join("; ");
}

/** Parses a raw tool input against the stage schema. */
export function validateRaw<T>(
  schema: ZodType<T>,
  raw: unknown,
): StructuredResult<T> {
  const parsed = schema.safeParse(raw);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, error: describeIssues(parsed.error) };
}
