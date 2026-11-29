import type { Usage } from "../shared/stages";
import { toResponse, type MessageLike } from "./message";
import type { ToolLoopRequest, ToolLoopResponse, ToolResult, UserBlock } from "./types";

/** Lookups per question before the model must answer (spec §3). */
export const MAX_LOOKUPS = 8;
/** A longer tool result is cut, with a note. */
export const RESULT_MAX_CHARS = 20_000;

export type Block = { type: string; [key: string]: unknown };
export type LoopMessage = { role: "user" | "assistant"; content: Block[] };
/** One request: the conversation so far in, the model's message out. */
export type SendTurn = (messages: LoopMessage[]) => Promise<MessageLike>;

const EPHEMERAL = { type: "ephemeral" } as const;

/** The user prompt as one string, as the fake matches it and traces show it. */
export const userText = (blocks: readonly UserBlock[]): string => blocks.map((b) => b.text).join("\n\n");

export const noLookupsLeft = (tool: string): string => `No lookups left. Answer now by calling ${tool}.`;

export function clipResult(s: string): string {
  if (s.length <= RESULT_MAX_CHARS) return s;
  return `${s.slice(0, RESULT_MAX_CHARS)}\n[cut: ${s.length - RESULT_MAX_CHARS} more characters not shown]`;
}

/**
 * A copy with cache_control on the newest message's last block, so each request caches the conversation so far
 * and the next one reads it. Only the request's copy is marked: moving the mark edits neither the cache nor the
 * model's earlier thinking.
 */
export function markTail(messages: readonly LoopMessage[]): LoopMessage[] {
  const out = messages.map((m) => ({ ...m, content: [...m.content] }));
  const content = out.at(-1)?.content;
  const last = content?.at(-1);
  if (content && last) content[content.length - 1] = { ...last, cache_control: EPHEMERAL };
  return out;
}

/**
 * The model may call lookup tools, whose results go back to it, until it calls the answer tool (spec §3). The
 * history is append-only: each response's content goes back verbatim, thinking blocks and signatures included.
 */
export async function runToolLoop(send: SendTurn, req: ToolLoopRequest): Promise<ToolLoopResponse> {
  const maxLookups = req.maxLookups ?? MAX_LOOKUPS;
  const answer = req.answerTool.name;
  const lookupNames = new Set(req.lookupTools.map((t) => t.name));
  const messages: LoopMessage[] = [
    {
      role: "user",
      content: req.user.map((b) => ({ type: "text", text: b.text, ...(b.cache ? { cache_control: EPHEMERAL } : {}) })),
    },
  ];
  let lookups = 0;
  let thinkingBlocks = 0;
  let usage: Usage | undefined;
  for (let turns = 1; ; turns++) {
    req.signal?.throwIfAborted();
    const msg = await send(messages);
    const res = toResponse(msg, answer);
    thinkingBlocks += res.thinkingBlocks;
    if (res.usage) {
      usage = {
        inputTokens: (usage?.inputTokens ?? 0) + res.usage.inputTokens,
        outputTokens: (usage?.outputTokens ?? 0) + res.usage.outputTokens,
      };
    }
    const calls = msg.content.filter((b) => b.type === "tool_use");
    const answered = calls.some((b) => b.name === answer);
    // A lookup past the budget is answered with an error, so the model gets one more turn after that: +2.
    if (answered || calls.length === 0 || msg.stop_reason !== "tool_use" || turns >= maxLookups + 2) {
      return { ...res, thinkingBlocks, ...(usage ? { usage } : {}), turns };
    }
    messages.push({ role: "assistant", content: msg.content as Block[] });
    const results: Block[] = [];
    for (const call of calls) {
      req.signal?.throwIfAborted();
      let result: ToolResult;
      if (!call.name || !lookupNames.has(call.name)) {
        result = { content: `There is no tool named ${call.name}.`, isError: true };
      } else if (lookups >= maxLookups) {
        result = { content: `Not run: the ${maxLookups} lookups are used up. Answer now by calling ${answer}.`, isError: true };
      } else {
        lookups++;
        result = await req.runTool(call.name, call.input);
      }
      results.push({
        type: "tool_result",
        tool_use_id: call.id,
        content: clipResult(result.content),
        ...(result.isError ? { is_error: true } : {}),
      });
    }
    if (lookups >= maxLookups) results.push({ type: "text", text: noLookupsLeft(answer) });
    messages.push({ role: "user", content: results });
  }
}
