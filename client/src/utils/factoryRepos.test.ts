import type {
  Requirement,
  RequirementCheck,
  WatchedRepo,
} from "../Services/FactoryService";
import {
  cellOf,
  checkedLine,
  countLine,
  detailLine,
  endLabelOf,
  formatDaysAge,
  githubUrl,
  gridColumns,
  groupChecks,
  isNotConnected,
  kindOf,
  repoPath,
} from "./factoryRepos";

const NOW = "2026-12-03T18:42:43.000Z";

const requirements: Requirement[] = [
  {
    id: "push",
    title: "Push access",
    description: "Can push.",
    scope: "github",
  },
  { id: "qa", title: "QA section", description: "Has QA.", scope: "repo" },
  { id: "demo", title: "Demo env", description: "Has a demo.", scope: "repo" },
];

const pass = (requirementId: string): RequirementCheck => ({
  requirementId,
  status: "pass",
  detail: null,
  step: null,
});
const fail = (requirementId: string): RequirementCheck => ({
  requirementId,
  status: "fail",
  detail: `${requirementId} is missing.`,
  step: null,
});

function repo(
  checks: RequirementCheck[],
  overrides: Partial<WatchedRepo> = {},
): WatchedRepo {
  return {
    repo: "playola-radio/playola",
    base: "develop",
    baseSha: "9c03e7b",
    checkedAt: "2026-12-03T18:39:43.000Z",
    checks,
    fixPrompt: null,
    ...overrides,
  };
}

test("cellOf reads a pass as met, a fail as missing and no check as not checked", () => {
  const r = repo([pass("push"), fail("qa")]);
  expect(cellOf(r, "push")).toBe("met");
  expect(cellOf(r, "qa")).toBe("missing");
  expect(cellOf(r, "demo")).toBe("notChecked");
});

test("groupChecks keeps requirement order and puts a requirement with no check under not checked", () => {
  const r = repo([pass("demo"), fail("qa"), pass("push")]);
  const groups = groupChecks(r, requirements);
  expect(groups.missing.map((item) => item.requirement.id)).toEqual(["qa"]);
  expect(groups.met.map((item) => item.requirement.id)).toEqual([
    "push",
    "demo",
  ]);
  expect(groups.notChecked).toEqual([]);
  expect(groups.missing[0].check).toEqual(fail("qa"));

  const partly = groupChecks(repo([fail("demo"), fail("push")]), requirements);
  expect(partly.missing.map((item) => item.requirement.id)).toEqual([
    "push",
    "demo",
  ]);
  expect(partly.notChecked.map((item) => item.requirement.id)).toEqual(["qa"]);
});

test("endLabelOf counts what's missing first, then any unchecked requirement, else all met", () => {
  expect(endLabelOf(repo([fail("push"), fail("qa")]), requirements)).toEqual({
    kind: "missing",
    count: 2,
    label: "2 missing",
  });
  expect(endLabelOf(repo([fail("qa")]), requirements)).toEqual({
    kind: "missing",
    count: 1,
    label: "1 missing",
  });
  expect(endLabelOf(repo([pass("push"), pass("qa")]), requirements)).toEqual({
    kind: "notChecked",
    count: 0,
    label: "Not checked yet",
  });
  expect(
    endLabelOf(repo([pass("push"), pass("qa"), pass("demo")]), requirements),
  ).toEqual({ kind: "allMet", count: 0, label: "All met" });
});

test("countLine counts a not-checked-yet repo in neither group", () => {
  const repos = [
    repo([pass("push"), pass("qa"), pass("demo")]),
    repo([fail("qa"), pass("push"), pass("demo")]),
    repo([pass("push"), pass("qa")]),
  ];
  expect(countLine(repos, requirements)).toEqual({
    allMet: 1,
    missing: 1,
    requirements: "3 requirements",
  });
  expect(countLine([], requirements.slice(0, 1))).toEqual({
    allMet: 0,
    missing: 0,
    requirements: "1 requirement",
  });
});

test("checkedLine shows the base and the check's age, or not checked yet", () => {
  expect(checkedLine(repo([]), NOW)).toBe("base develop · checked 3 min ago");
  expect(checkedLine(repo([], { checkedAt: null }), NOW)).toBe(
    "base develop · not checked yet",
  );
});

test("detailLine adds the first 7 of the base commit only when it and the check time are set", () => {
  const sha = "4f2a91c0d3b8e6f1a2b4c5d6e7f8091a2b3c4d5e";
  expect(detailLine(repo([], { baseSha: sha }), NOW)).toBe(
    "base develop · checked 3 min ago at 4f2a91c",
  );
  expect(detailLine(repo([], { baseSha: null }), NOW)).toBe(
    "base develop · checked 3 min ago",
  );
  expect(detailLine(repo([], { checkedAt: null }), NOW)).toBe(
    "base develop · not checked yet",
  );
});

test("formatDaysAge switches to days at 24 hours", () => {
  const minute = 60_000;
  const hour = 60 * minute;
  expect(formatDaysAge(23 * hour + 59 * minute)).toBe("23 h 59 min");
  expect(formatDaysAge(24 * hour)).toBe("1 day");
  expect(formatDaysAge(72 * hour)).toBe("3 days");
});

test("githubUrl points at the repo on GitHub", () => {
  expect(githubUrl("playola-radio/playola")).toBe(
    "https://github.com/playola-radio/playola",
  );
});

test("isNotConnected is true while requirements or repos are missing", () => {
  const base = { recentChecks: [], receivedAt: null, serverNow: NOW };
  expect(isNotConnected({ ...base, requirements: null, repos: null })).toBe(
    true,
  );
  expect(isNotConnected({ ...base, requirements, repos: null })).toBe(true);
  expect(isNotConnected({ ...base, requirements, repos: [] })).toBe(false);
});

test("kindOf names who fixes a requirement, shorter in a grid header", () => {
  expect(kindOf(requirements[0])).toBe("GitHub · you fix");
  expect(kindOf(requirements[1])).toBe("In repo · prompt fixes");
  expect(kindOf(requirements[1], true)).toBe("In repo · prompt");
});

test("repoPath is the repo's page", () => {
  expect(repoPath("playola-radio/playola")).toBe(
    "/factory/repos/playola-radio/playola",
  );
});

describe("gridColumns", () => {
  it("uses the drawn 340 px repo and 170 px end columns while they fit in 1360 px", () => {
    expect(gridColumns(6)).toEqual({ repo: 340, end: 170, minWidth: 894 });
    expect(gridColumns(13)).toEqual({ repo: 340, end: 170, minWidth: 1342 });
  });

  it("narrows to a 280 px repo and 120 px end column so 15 requirements fit at 64 px each", () => {
    expect(gridColumns(14)).toEqual({ repo: 280, end: 120, minWidth: 1296 });
    expect(gridColumns(15)).toEqual({ repo: 280, end: 120, minWidth: 1360 });
  });

  it("is wider than 1360 px past 15, so the grid scrolls", () => {
    expect(gridColumns(16).minWidth).toBe(1424);
  });
});
