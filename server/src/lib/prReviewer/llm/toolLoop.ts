import {
  validateRaw,
  type TokenUsage,
  type ToolLoopRequest,
  type ToolLoopResult,
  type ToolResult,
  type UserBlock,
} from "./LlmClient.js";

/**
 * The tool loop both LLM clients share (ported from the chapters app's
 * `runToolLoop`). A client supplies `send(messages) → message`: the Anthropic
 * client sends it to the API, the fake answers from its script.
 */

/** Lookups per answer before the model must answer. */
export const MAX_LOOKUPS = 8;
/** A longer tool result is cut, with a note. */
export const RESULT_MAX_CHARS = 20_000;

export type Block = { type: string; [key: string]: unknown };
export type LoopMessage = { role: "user" | "assistant"; content: Block[] };

/** The slice of an API message the loop reads. */
export interface MessageLike {
  content: Block[];
  stop_reason: string | null;
  usage?: {
    input_tokens?: number | null;
    output_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
    cache_read_input_tokens?: number | null;
  };
}

/** One request: the conversation so far in, the model's message out. */
export type SendTurn = (messages: LoopMessage[]) => Promise<MessageLike>;

const EPHEMERAL = { type: "ephemeral" } as const;

export const noLookupsLeft = (tool: string): string =>
  `No lookups left. Answer now by calling ${tool}.`;

export function clipResult(s: string): string {
  if (s.length <= RESULT_MAX_CHARS) return s;
  return `${s.slice(0, RESULT_MAX_CHARS)}\n[cut: ${s.length - RESULT_MAX_CHARS} more characters not shown]`;
}

/** The first user message: one text block per UserBlock, cached ones marked. */
export function userContent(blocks: readonly UserBlock[]): Block[] {
  return blocks.map((b) => ({
    type: "text",
    text: b.text,
    ...(b.cache ? { cache_control: EPHEMERAL } : {}),
  }));
}

/**
 * A copy with cache_control on the newest message's last block, so each
 * request caches the conversation so far and the next one reads it. Only the
 * request's copy is marked: the stored history is never edited.
 */
export function markTail(messages: readonly LoopMessage[]): LoopMessage[] {
  const out = messages.map((m) => ({ ...m, content: [...m.content] }));
  const content = out.at(-1)?.content;
  const last = content?.at(-1);
  if (content && last)
    content[content.length - 1] = { ...last, cache_control: EPHEMERAL };
  return out;
}

const zeroUsage = (): TokenUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheCreationInputTokens: 0,
  cacheReadInputTokens: 0,
});

function addUsage(total: TokenUsage, u: MessageLike["usage"]): void {
  if (!u) return;
  total.inputTokens += u.input_tokens ?? 0;
  total.outputTokens += u.output_tokens ?? 0;
  total.cacheCreationInputTokens += u.cache_creation_input_tokens ?? 0;
  total.cacheReadInputTokens += u.cache_read_input_tokens ?? 0;
}

/**
 * The model may call lookup tools, whose results go back to it, until it
 * calls the answer tool. The same tools are offered on every turn (lookups
 * first, the answer tool last) with `tool_choice: auto`. The history is
 * append-only: each response's content goes back verbatim, thinking blocks
 * included. At most `maxLookups` lookups run; a lookup past the budget gets an
 * error result, and the loop makes at most `maxLookups + 2` requests.
 */
export async function runToolLoop<T>(
  send: SendTurn,
  req: ToolLoopRequest<T>,
): Promise<ToolLoopResult<T>> {
  const maxLookups = req.maxLookups ?? MAX_LOOKUPS;
  const answer = req.answerTool.name;
  const lookupNames = new Set(req.lookupTools.map((t) => t.name));
  const messages: LoopMessage[] = [
    { role: "user", content: userContent(req.user) },
  ];
  const usage = zeroUsage();
  let lookups = 0;
  for (let turns = 1; ; turns++) {
    req.signal?.throwIfAborted();
    const msg = await send(messages);
    addUsage(usage, msg.usage);
    const calls = msg.content.filter((b) => b.type === "tool_use");
    const answerCall = calls.find((b) => b.name === answer);
    if (answerCall) {
      const parsed = validateRaw(req.answerTool.schema, answerCall.input);
      if (parsed.ok) return { ok: true, value: parsed.value, turns, usage };
      return {
        ok: false,
        text: textOf(msg),
        error: `The ${answer} input was invalid: ${parsed.error}`,
        stopReason: msg.stop_reason,
        turns,
        usage,
      };
    }
    if (
      calls.length === 0 ||
      msg.stop_reason !== "tool_use" ||
      turns >= maxLookups + 2
    ) {
      return {
        ok: false,
        text: textOf(msg),
        error:
          calls.length === 0
            ? `The model did not call ${answer}.`
            : `The model was still looking things up after ${turns} turns.`,
        stopReason: msg.stop_reason,
        turns,
        usage,
      };
    }
    messages.push({ role: "assistant", content: msg.content });
    const results: Block[] = [];
    for (const call of calls) {
      req.signal?.throwIfAborted();
      const name = typeof call.name === "string" ? call.name : "";
      let result: ToolResult;
      if (!lookupNames.has(name)) {
        result = { content: `There is no tool named ${name}.`, isError: true };
      } else if (lookups >= maxLookups) {
        result = {
          content: `Not run: the ${maxLookups} lookups are used up. Answer now by calling ${answer}.`,
          isError: true,
        };
      } else {
        lookups++;
        result = await req.runTool(name, call.input);
      }
      results.push({
        type: "tool_result",
        tool_use_id: call.id,
        content: clipResult(result.content),
        ...(result.isError ? { is_error: true } : {}),
      });
    }
    if (lookups >= maxLookups)
      results.push({ type: "text", text: noLookupsLeft(answer) });
    messages.push({ role: "user", content: results });
  }
}

function textOf(msg: MessageLike): string {
  return msg.content
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("\n\n")
    .trim();
}
