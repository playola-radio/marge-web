import { assert } from "chai";
import { z } from "zod";
import type { ToolLoopRequest } from "./LlmClient.js";
import {
  clipResult,
  markTail,
  MAX_LOOKUPS,
  noLookupsLeft,
  RESULT_MAX_CHARS,
  runToolLoop,
  type Block,
  type LoopMessage,
  type MessageLike,
} from "./toolLoop.js";

const answerTool = {
  name: "emit_answer",
  description: "Answer.",
  schema: z.object({ answer: z.string() }),
};
const lookupTools = [
  { name: "read_file", description: "Read.", schema: z.object({}) },
];

const usage = (n: number) => ({
  input_tokens: n,
  output_tokens: 1,
  cache_creation_input_tokens: 2,
  cache_read_input_tokens: 3,
});

let ids = 0;
const lookupTurn = (input: unknown = { path: "a.ts" }): MessageLike => ({
  content: [
    { type: "tool_use", id: `t${++ids}`, name: "read_file", input } as Block,
  ],
  stop_reason: "tool_use",
  usage: usage(10),
});
const answerTurn = (answer: string): MessageLike => ({
  content: [
    { type: "thinking", thinking: "hmm", signature: "sig" },
    {
      type: "tool_use",
      id: `t${++ids}`,
      name: "emit_answer",
      input: { answer },
    },
  ],
  stop_reason: "tool_use",
  usage: usage(20),
});

/** A send that answers from a script and records a deep copy of every request. */
function scripted(turns: MessageLike[]) {
  const requests: LoopMessage[][] = [];
  const send = async (messages: LoopMessage[]) => {
    requests.push(structuredClone(messages));
    const next = turns.shift();
    if (!next) throw new Error("no turn scripted");
    return next;
  };
  return { send, requests };
}

function request(
  runTool: ToolLoopRequest<{ answer: string }>["runTool"] = async () => ({
    content: "1  const a = 1;",
  }),
): ToolLoopRequest<{ answer: string }> {
  return {
    system: "sys",
    user: [{ text: "context", cache: true }, { text: "question" }],
    lookupTools,
    answerTool,
    runTool,
  };
}

describe("runToolLoop", () => {
  it("runs a lookup, then returns the answer with the turn count and summed usage", async () => {
    const { send, requests } = scripted([lookupTurn(), answerTurn("Because.")]);
    const ran: unknown[] = [];
    const res = await runToolLoop(
      send,
      request(async (name, input) => {
        ran.push([name, input]);
        return { content: "file text" };
      }),
    );
    assert.deepEqual(res, {
      ok: true,
      value: { answer: "Because." },
      turns: 2,
      usage: {
        inputTokens: 30,
        outputTokens: 2,
        cacheCreationInputTokens: 4,
        cacheReadInputTokens: 6,
      },
    });
    assert.deepEqual(ran, [["read_file", { path: "a.ts" }]]);
    const second = requests[1];
    assert.lengthOf(second, 3);
    assert.equal(second[1].role, "assistant");
    assert.equal(second[2].content[0].type, "tool_result");
    assert.equal(second[2].content[0].content, "file text");
    // The first message carries the cached context block as sent.
    assert.deepEqual(second[0].content[0], {
      type: "text",
      text: "context",
      cache_control: { type: "ephemeral" },
    });
  });

  it("clips a tool result over 20,000 characters", async () => {
    const { send, requests } = scripted([lookupTurn(), answerTurn("ok")]);
    await runToolLoop(
      send,
      request(async () => ({ content: "x".repeat(RESULT_MAX_CHARS + 50) })),
    );
    const sent = requests[1][2].content[0].content as string;
    assert.equal(sent, clipResult("x".repeat(RESULT_MAX_CHARS + 50)));
    assert.include(sent, "[cut: 50 more characters not shown]");
    assert.isBelow(sent.length, RESULT_MAX_CHARS + 100);
  });

  it("after 8 lookups says none are left, refuses more, and stops at the turn cap", async () => {
    const turns = Array.from({ length: MAX_LOOKUPS + 2 }, () => lookupTurn());
    const { send, requests } = scripted(turns);
    let ran = 0;
    const res = await runToolLoop(
      send,
      request(async () => {
        ran++;
        return { content: "x" };
      }),
    );
    assert.equal(ran, MAX_LOOKUPS);
    assert.lengthOf(requests, MAX_LOOKUPS + 2);
    const ninth = requests[MAX_LOOKUPS].at(-1)!.content;
    assert.deepEqual(ninth.at(-1), {
      type: "text",
      text: noLookupsLeft("emit_answer"),
    });
    const tenth = requests[MAX_LOOKUPS + 1].at(-1)!.content;
    assert.equal(tenth[0].is_error, true);
    assert.include(tenth[0].content as string, "lookups are used up");
    assert.isFalse(res.ok);
    assert.equal(res.turns, MAX_LOOKUPS + 2);
  });

  it("returns ok: false with the text when the model replies without emit_answer", async () => {
    const { send } = scripted([
      {
        content: [{ type: "text", text: "It retries twice." }],
        stop_reason: "end_turn",
      },
    ]);
    const res = await runToolLoop(send, request());
    assert.isFalse(res.ok);
    if (!res.ok) {
      assert.equal(res.text, "It retries twice.");
      assert.equal(res.stopReason, "end_turn");
      assert.equal(res.turns, 1);
    }
  });

  it("stops before the next request once the signal is aborted", async () => {
    const controller = new AbortController();
    const { send, requests } = scripted([lookupTurn(), answerTurn("late")]);
    const err = await runToolLoop(send, {
      ...request(async () => {
        controller.abort(new Error("deadline"));
        return { content: "x" };
      }),
      signal: controller.signal,
    }).then(
      () => null,
      (e: unknown) => e as Error,
    );
    assert.equal(err?.message, "deadline");
    assert.lengthOf(requests, 1);
  });
});

describe("markTail", () => {
  it("marks the newest message's last block on a copy only", () => {
    const history: LoopMessage[] = [
      { role: "user", content: [{ type: "text", text: "a" }] },
      { role: "assistant", content: [{ type: "text", text: "b" }] },
    ];
    const before = structuredClone(history);
    const marked = markTail(history);
    assert.deepEqual(history, before);
    assert.deepEqual(marked[1].content[0], {
      type: "text",
      text: "b",
      cache_control: { type: "ephemeral" },
    });
    assert.notProperty(marked[0].content[0], "cache_control");
  });
});
