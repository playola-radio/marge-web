import type { BuildEvent } from "../Services/FactoryService";
import {
  PR_OUTCOME_LABELS,
  formatDay,
  formatEventType,
  formatStarted,
  formatTime,
  formatTook,
  groupByDay,
  pillClass,
} from "./factoryHistory";

// Some ICU versions put a narrow no-break space (U+202F) before AM/PM.
const plain = (text: string) => text.replace(/\u202f/g, " ");

test("the tests run in UTC", () => {
  expect(new Date("2026-11-29T14:24:00.000Z").getTimezoneOffset()).toBe(0);
});

test("formatStarted gives the month, day and time", () => {
  expect(plain(formatStarted("2026-11-29T14:24:00.000Z"))).toBe(
    "Nov 29, 2:24 PM",
  );
  expect(plain(formatStarted("2026-11-30T00:34:59.999Z"))).toBe(
    "Nov 30, 12:34 AM",
  );
});

test("formatDay gives the month and day", () => {
  expect(formatDay("2026-11-29T23:59:59.000Z")).toBe("Nov 29");
});

test("formatTime gives the time of day", () => {
  expect(plain(formatTime("2026-11-29T09:04:00.000Z"))).toBe("9:04 AM");
  expect(plain(formatTime("2026-11-29T23:59:00.000Z"))).toBe("11:59 PM");
});

describe("formatTook", () => {
  const build = (live: boolean) => ({
    startedAt: "2026-11-23T12:32:00.000Z",
    lastEventAt: "2026-11-24T11:20:05.120Z",
    live: live ? { label: "Needs you", role: "attention" } : null,
  });

  test("an ended build took from its first event to its last", () => {
    expect(formatTook(build(false))).toBe("22 h 48 min");
  });

  test("a build in flight adds so far", () => {
    expect(formatTook(build(true))).toBe("22 h 48 min so far");
  });

  test("a build with one event took 0 s", () => {
    const at = "2026-11-23T12:32:00.000Z";
    expect(formatTook({ startedAt: at, lastEventAt: at, live: null })).toBe(
      "0 s",
    );
  });
});

test.each([
  ["pr opened", "PR opened"],
  ["design claimed", "Design claimed"],
  ["preview deployed", "Preview deployed"],
  ["skipped pr check", "Skipped PR check"],
  ["build refused for space", "Build refused for space"],
])("formatEventType(%j) is %j", (type, text) => {
  expect(formatEventType(type)).toBe(text);
});

test("PR_OUTCOME_LABELS names each outcome", () => {
  expect(PR_OUTCOME_LABELS).toEqual({
    merged: "Merged",
    closed: "Closed",
    opened: "Opened",
    not_opened: "Not opened",
  });
});

describe("groupByDay", () => {
  const event = (id: string, at: string): BuildEvent => ({
    id,
    at,
    pr: null,
    type: "pr started",
  });

  test("splits at midnight and keeps the order sent", () => {
    const events = [
      event("a", "2026-11-30T00:34:00.000Z"),
      event("b", "2026-11-30T00:00:00.000Z"),
      event("c", "2026-11-29T23:59:59.999Z"),
      event("d", "2026-11-29T14:24:00.000Z"),
    ];
    expect(
      groupByDay(events).map(({ day, events }) => [
        day,
        events.map((e) => e.id),
      ]),
    ).toEqual([
      ["Nov 30", ["a", "b"]],
      ["Nov 29", ["c", "d"]],
    ]);
  });

  test("the same day in another year is another group", () => {
    const events = [
      event("a", "2026-11-29T10:00:00.000Z"),
      event("b", "2025-11-29T10:00:00.000Z"),
    ];
    expect(
      groupByDay(events).map(({ day, events }) => [day, events.length]),
    ).toEqual([
      ["Nov 29", 1],
      ["Nov 29", 1],
    ]);
  });

  test("no events, no groups", () => {
    expect(groupByDay([])).toEqual([]);
  });
});

test("pillClass names each outcome", () => {
  expect(pillClass({ outcome: "merged" })).toBe("pill pill--merged");
  expect(pillClass({ outcome: "closed" })).toBe("pill pill--closed");
  expect(pillClass({ outcome: "opened" })).toBe("pill pill--opened");
  expect(pillClass({ outcome: "not_opened" })).toBe("pill pill--not-opened");
});
