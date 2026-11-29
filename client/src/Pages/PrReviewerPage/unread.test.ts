import type { Thread } from "../../Services/PrReviewerService";
import { isUnread, readSeen, writeSeen } from "./unread";

function thread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: "t1",
    runId: "r1",
    headSha: "a".repeat(40),
    anchor: { kind: "general" },
    chapterNumber: null,
    status: "answered",
    activity: null,
    failure: null,
    resolved: false,
    messages: [
      {
        id: "m1",
        role: "user",
        body: "Why?",
        lookups: null,
        model: null,
        createdAt: "2026-11-27T17:30:00.000Z",
      },
      {
        id: "m2",
        role: "assistant",
        body: "Because.",
        lookups: [],
        model: "claude-opus-5-5",
        createdAt: "2026-11-27T17:30:10.000Z",
      },
    ],
    createdAt: "2026-11-27T17:30:00.000Z",
    updatedAt: "2026-11-27T17:30:10.000Z",
    ...overrides,
  };
}

beforeEach(() => localStorage.clear());

test("an unknown thread with an answer is unread", () => {
  expect(isUnread(thread(), {})).toBe(true);
});

test("a thread whose latest answer was seen is read", () => {
  expect(isUnread(thread(), { t1: "m2" })).toBe(false);
});

test("a thread waiting on a follow-up or failed is never unread", () => {
  expect(isUnread(thread({ status: "asking" }), {})).toBe(false);
  expect(isUnread(thread({ status: "failed" }), {})).toBe(false);
});

test("corrupt or missing storage reads as nothing seen", () => {
  expect(readSeen("a@b.c")).toEqual({});
  localStorage.setItem("pr-reviewer-unread:a@b.c", "{not json");
  expect(readSeen("a@b.c")).toEqual({});
  localStorage.setItem("pr-reviewer-unread:a@b.c", "[1,2]");
  expect(readSeen("a@b.c")).toEqual({});
});

test("seen state round-trips under the lowercased email", () => {
  writeSeen("Brian@Playola.fm", { t1: "m2" });
  expect(localStorage.getItem("pr-reviewer-unread:brian@playola.fm")).toBe(
    '{"t1":"m2"}',
  );
  expect(readSeen("brian@playola.fm")).toEqual({ t1: "m2" });
});
