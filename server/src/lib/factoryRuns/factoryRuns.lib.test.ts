import { assert } from "chai";
import type { RunEvent } from "../factoryHistory/index.js";
import type { FactoryBuild } from "../factorySync/index.js";
import {
  describeRun,
  githubPrSearchUrl,
  inFlightStatuses,
  parseBuildTitle,
  parsePullRequestUrl,
  sortRunEvents,
  type StoredSnapshot,
} from "./index.js";

const RUN = "98093cbb-16c0-43a9-b026-cc9b1d91c47a";
const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const minute = (n: number) => new Date(Date.UTC(2026, 10, 1, 10, n));

let lastId = 0;
/** Each event is a minute later than the one made before it. */
const event = (
  type: string,
  pr: number | null = 1,
  over: Partial<RunEvent> = {},
): RunEvent => {
  lastId += 1;
  return {
    id: uuid(lastId),
    runId: RUN,
    at: minute(lastId).toISOString(),
    repo: "playola-radio/playola",
    design: "014-recorded-shows",
    pr,
    type,
    pullRequestUrl: null,
    ...over,
  };
};
const prUrl = (n: number) =>
  `https://github.com/playola-radio/playola/pull/${n}`;
const LIVE = {
  label: "Needs you",
  role: "attention",
  reason: "Merge it.",
  ownerBlocker: null,
};

describe("factoryRuns", () => {
  beforeEach(() => {
    lastId = 0;
  });

  describe("parseBuildTitle", () => {
    for (const [design, title] of [
      ["014-recorded-shows", "014 Recorded shows"],
      ["recorded-shows", "recorded-shows"],
      ["14-recorded-shows", "14-recorded-shows"],
      ["014-", "014-"],
    ]) {
      it(`reads ${design} as "${title}"`, () => {
        assert.strictEqual(parseBuildTitle(design), title);
      });
    }
  });

  describe("outcome of a build", () => {
    const finished = () => event("design finished", null);
    const abandoned = () => event("design abandoned", null);

    it("is finished before it is abandoned", () => {
      const run = describeRun([finished(), abandoned()], LIVE);
      assert.strictEqual(run.outcome, "finished");
      assert.isNull(run.live);
    });

    it("is abandoned before it is live", () => {
      const run = describeRun([abandoned(), event("pr started")], LIVE);
      assert.strictEqual(run.outcome, "abandoned");
      assert.isNull(run.live);
    });

    it("is live when nothing is recorded and the report has it", () => {
      const run = describeRun([event("pr merged")], LIVE);
      assert.isNull(run.outcome);
      assert.deepEqual(run.live, LIVE);
    });

    it("is nothing otherwise", () => {
      const run = describeRun([event("pr merged")], null);
      assert.isNull(run.outcome);
      assert.isNull(run.live);
    });
  });

  it("describes a run by its first event and its earliest and latest times, whatever order they come in", () => {
    const first = event("design claimed", null);
    const second = event("pr started", 1, {
      repo: "other/repo",
      design: "other",
    });
    const run = describeRun([second, first], null);
    assert.deepEqual(run, {
      runId: RUN,
      repo: "playola-radio/playola",
      title: "014 Recorded shows",
      outcome: null,
      live: null,
      startedAt: first.at,
      lastEventAt: second.at,
      prs: [
        {
          position: 1,
          outcome: "not_opened",
          pullRequest: null,
          searchUrl: null,
        },
      ],
    });
  });

  describe("outcome of a pull request", () => {
    for (const [types, outcome] of [
      [["pr merged", "pr closed", "pr opened"], "merged"],
      [["pr closed", "pr opened"], "closed"],
      [["pr opened", "pr started"], "opened"],
      [["pr started"], "not_opened"],
    ] as const) {
      it(`is ${outcome} with ${types.join(", ")}`, () => {
        const { prs } = describeRun(
          types.map((type) => event(type)),
          null,
        );
        assert.lengthOf(prs, 1);
        assert.strictEqual(prs[0].outcome, outcome);
      });
    }

    it("is worked out for each pull request on its own, lowest first", () => {
      const { prs } = describeRun(
        [
          event("pr started", 10),
          event("pr merged", 2, { pullRequestUrl: prUrl(812) }),
        ],
        null,
      );
      assert.deepEqual(
        prs.map((pr) => [pr.position, pr.outcome, pr.pullRequest?.number]),
        [
          [2, "merged", 812],
          [10, "not_opened", undefined],
        ],
      );
    });

    it("ignores events of the build itself", () => {
      const { prs } = describeRun(
        [event("design claimed", null), event("design finished", null)],
        null,
      );
      assert.deepEqual(prs, []);
    });
  });

  describe("link of a pull request", () => {
    const opened = (pullRequestUrl: string | null) =>
      event("pr opened", 1, { pullRequestUrl });
    const merged = (pullRequestUrl: string | null) =>
      event("pr merged", 1, { pullRequestUrl });
    const closed = (pullRequestUrl: string | null) =>
      event("pr closed", 1, { pullRequestUrl });
    const link = (events: RunEvent[]) =>
      describeRun(events, null).prs[0].pullRequest;

    it("prefers opened, then merged, then closed, whichever came last", () => {
      const all = [opened(prUrl(1)), merged(prUrl(2)), closed(prUrl(3))];
      assert.deepEqual(link(all), { number: 1, url: prUrl(1) });
      assert.deepEqual(link(all.slice(1)), { number: 2, url: prUrl(2) });
      assert.deepEqual(link(all.slice(2)), { number: 3, url: prUrl(3) });
    });

    it("prefers the newest within a type", () => {
      const older = opened(prUrl(1));
      const newer = opened(prUrl(2));
      assert.strictEqual(link([newer, older])?.number, 2);
    });

    it("falls through an unusable address to the next usable one", () => {
      assert.strictEqual(
        link([
          opened(prUrl(1)),
          opened("https://example.com"),
          merged(prUrl(2)),
        ])?.number,
        1,
      );
      assert.strictEqual(
        link([opened("https://example.com"), merged(prUrl(2))])?.number,
        2,
      );
      assert.isNull(link([opened("https://example.com"), merged(null)]));
    });
  });

  describe("parsePullRequestUrl", () => {
    for (const url of [
      prUrl(1172),
      "https://github.com/a/.github/pull/1",
      "https://github.com/a_b/c-d.e/pull/10",
    ]) {
      it(`takes ${url}`, () => {
        const number = Number(url.slice(url.lastIndexOf("/") + 1));
        assert.deepEqual(parsePullRequestUrl(url), { number, url });
      });
    }

    for (const raw of [
      null,
      "",
      "http://github.com/a/b/pull/1",
      "https://example.com/a/b/pull/1",
      "https://github.com.example.com/a/b/pull/1",
      "https://user@github.com/a/b/pull/1",
      "https://github.com/a/b/pull/1?x=1",
      "https://github.com/a/b/pull/1#x",
      "https://github.com/a/b/pull/1/",
      "https://github.com/a/b/pull/1\n",
      " https://github.com/a/b/pull/1",
      "https://github.com/a/b/pull/0",
      "https://github.com/a/b/pull/07",
      "https://github.com/a/b/pull/1/files",
      "https://github.com/./b/pull/1",
      "https://github.com/../b/pull/1",
      "https://github.com/a/./pull/1",
      "https://github.com/a/../pull/1",
      "https://github.com/a b/c/pull/1",
      "https://github.com/a/b/pull/9007199254740992",
    ]) {
      it(`refuses ${JSON.stringify(raw)}`, () => {
        assert.isNull(parsePullRequestUrl(raw));
      });
    }
  });

  describe("githubPrSearchUrl", () => {
    it("searches for the pull request's branch", () => {
      assert.strictEqual(
        githubPrSearchUrl("playola-radio/marge-web", "003-pr-reviewer-read", 1),
        "https://github.com/playola-radio/marge-web/pulls?q=is%3Apr+head%3Afactory%2F003-pr-reviewer-read%2Fpr-1",
      );
    });

    for (const [repo, design] of [
      ["playola", "014-x"],
      ["a/b/c", "014-x"],
      ["/b", "014-x"],
      ["a/", "014-x"],
      ["./b", "014-x"],
      ["../b", "014-x"],
      ["a/.", "014-x"],
      ["a/..", "014-x"],
      ["a b/c", "014-x"],
      ["a/b", "014 x"],
      ["a/b", "014/x"],
      ["a/b", '014"x'],
      ["a/b", "."],
      ["a/b", ".."],
      ["a/b", ""],
    ]) {
      it(`is null for repo "${repo}" and design "${design}"`, () => {
        assert.isNull(githubPrSearchUrl(repo, design, 1));
      });
    }

    const searchUrl = (events: RunEvent[]) =>
      describeRun(events, null).prs[0].searchUrl;

    it("is given to each opened pull request with no link stored", () => {
      for (const type of ["pr opened", "pr closed", "pr merged"]) {
        assert.strictEqual(
          searchUrl([event(type, 3)]),
          "https://github.com/playola-radio/playola/pulls?q=is%3Apr+head%3Afactory%2F014-recorded-shows%2Fpr-3",
        );
      }
    });

    it("is null when a link is stored", () => {
      assert.isNull(
        searchUrl([event("pr opened", 1, { pullRequestUrl: prUrl(1) })]),
      );
    });

    it("is null when the pull request was never opened", () => {
      assert.isNull(searchUrl([event("pr started")]));
    });
  });

  describe("sortRunEvents", () => {
    const at = minute(0).toISOString();
    const same = (type: string, pr: number | null) => event(type, pr, { at });
    const label = (e: RunEvent) => `${e.pr ?? "build"} ${e.type}`;

    const inOrder = () => {
      const prTypes = [
        "pr started",
        "pr implemented",
        "gate started",
        "gate pass cached",
        "gate clean",
        "pr opened",
        "review started",
        "review round",
        "pr waiting on owner",
        "something new",
        "pr needs attention",
        "pr closed",
        "pr merged",
      ];
      const ordered = [
        same("design claimed", null),
        ...prTypes.map((type) => same(type, 2)),
        ...prTypes.map((type) => same(type, 10)),
        same("build refused for space", null),
        same("design finished", null),
      ];
      // Ids run backwards, so only the order under test can produce this.
      return ordered.map((e, i) => ({ ...e, id: uuid(ordered.length - i) }));
    };

    it("puts events of one time in build order, whatever order they arrive in", () => {
      const expected = inOrder();
      const rotated = [...expected.slice(11), ...expected.slice(0, 11)];
      for (const arrived of [expected, [...expected].reverse(), rotated]) {
        assert.deepEqual(
          sortRunEvents(arrived).map(label),
          expected.map(label),
        );
      }
    });

    it("puts design abandoned after everything else of its time", () => {
      const events = [
        same("design abandoned", null),
        same("build refused for space", null),
      ];
      assert.deepEqual(
        sortRunEvents(events).map((e) => e.type),
        ["build refused for space", "design abandoned"],
      );
    });

    it("puts events alike in everything else by id", () => {
      const a = same("review round", 1);
      const b = same("review round", 1);
      assert.deepEqual(sortRunEvents([b, a]), [a, b]);
    });

    it("never reorders events of different times by type", () => {
      const events = [
        event("design finished", null),
        event("pr merged"),
        event("design claimed", null),
        event("pr started"),
      ];
      assert.deepEqual(sortRunEvents([...events].reverse()), events);
    });
  });

  describe("inFlightStatuses", () => {
    const build = (n: number, over: Partial<FactoryBuild>): FactoryBuild => ({
      runId: uuid(n),
      repo: "playola-radio/playola",
      designNumber: "014",
      designName: "Recorded shows",
      status: "running",
      stages: ["Implement"],
      currentStage: 0,
      reason: "Implementing.",
      pr: { position: 1, total: 1, number: null, url: null },
      lastEventAt: "2026-11-21T18:00:00.000Z",
      ...over,
    });
    const status = (key: string, label: string, role: string) => ({
      key,
      label,
      shortLabel: label.slice(0, 12),
      role,
    });
    const stored = (builds: FactoryBuild[]): StoredSnapshot => ({
      catalog: {
        statuses: [
          status("needs_you", "Needs you", "attention"),
          status("running", "Running", "active"),
          status("done", "Done", "complete"),
        ],
      },
      snapshot: {
        builds,
        counts: { upNext: 0, planNotFinished: 0, done: 0 },
      },
      receivedAt: "2026-11-21T18:42:31.410Z",
    });

    it("is empty with no stored report", () => {
      assert.strictEqual(inFlightStatuses(null).size, 0);
    });

    it("holds each build's status and reason, without the complete ones", () => {
      const map = inFlightStatuses(
        stored([build(1, { status: "done" }), build(2, {})]),
      );
      assert.deepEqual(
        [...map],
        [
          [
            uuid(2),
            {
              label: "Running",
              role: "active",
              reason: "Implementing.",
              ownerBlocker: null,
            },
          ],
        ],
      );
    });

    it("orders by status, then oldest news, then repo, then design number", () => {
      const builds = [
        build(1, {
          status: "needs_you",
          lastEventAt: "2026-11-21T19:00:00.000Z",
        }),
        // As text, "…00.500Z" sorts before "…00Z"; as a time it is later.
        build(2, { lastEventAt: "2026-11-21T17:00:00Z" }),
        build(3, { lastEventAt: "2026-11-21T17:00:00.500Z" }),
        build(4, { repo: "Z/z", designNumber: "020" }),
        build(5, { repo: "a/a", designNumber: "003" }),
        build(6, { repo: "a/a", designNumber: "010" }),
      ];
      for (const arrived of [builds, [...builds].reverse()]) {
        assert.deepEqual(
          [...inFlightStatuses(stored(arrived)).keys()],
          [1, 2, 3, 4, 5, 6].map(uuid),
        );
      }
    });
  });
});
