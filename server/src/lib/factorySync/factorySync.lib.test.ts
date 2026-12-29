import { assert } from "chai";
import { parseSync } from "./index.js";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const ANSWER_ID = "6f1d2c8e-0b7a-4c55-9d1e-2a9b3f4c5d6e";

/** A push as a factory that predates design 006 sends it. */
function oldSync(): Json {
  return {
    catalog: {
      statuses: [
        {
          key: "running",
          label: "Running",
          shortLabel: "Running",
          role: "active",
        },
      ],
    },
    snapshot: {
      builds: [],
      counts: { upNext: 0, planNotFinished: 0, done: 0 },
    },
    events: [],
    artifacts: [],
  };
}

const step = (title: string) => ({
  title,
  text: "Settings → Collaborators and teams → Add people → marge-watson, role Write.",
  linkLabel: "Open collaborator settings",
  url: "https://github.com/playola-radio/playola-radio-ios/settings/access",
});

const pass = (requirementId: string) => ({
  requirementId,
  status: "pass",
  detail: null,
  step: null,
});

/** The contract's example: requirements, one watched repo and one answer. */
function newSync(): Json {
  const body = oldSync();
  body.catalog.requirements = [
    {
      id: "marge_watson_push",
      title: "Push access",
      description: "marge-watson can push branches and open pull requests.",
      scope: "github",
    },
    {
      id: "greptile",
      title: "Greptile",
      description: "Greptile reviews pull requests here.",
      scope: "github",
    },
    {
      id: "qa_section",
      title: "QA section",
      description: "A “## QA” section in CLAUDE.md or AGENTS.md.",
      scope: "repo",
    },
    {
      id: "demo_environment",
      title: "Demo environment",
      description: "A factory/DEMO.md that brings up a safe demo.",
      scope: "repo",
    },
  ];
  body.snapshot.repos = [
    {
      repo: "playola-radio/playola-radio-ios",
      base: "develop",
      baseSha: "9c1e7b2",
      checkedAt: "2026-12-03T18:39:10.000Z",
      checks: [
        {
          requirementId: "marge_watson_push",
          status: "fail",
          detail: "marge-watson has read access only.",
          step: step("Give marge-watson write access"),
        },
        {
          requirementId: "qa_section",
          status: "fail",
          detail: "CLAUDE.md on develop has no “## QA” section.",
          step: null,
        },
      ],
      fixPrompt: "You are working in playola-radio/playola-radio-ios.\n\n…",
    },
  ];
  body.onboardResults = [
    {
      id: ANSWER_ID,
      outcome: "not_added",
      base: "main",
      baseSha: "7d41c0e",
      checkedAt: "2026-12-03T16:41:52.000Z",
      checks: [
        pass("marge_watson_push"),
        {
          requirementId: "greptile",
          status: "fail",
          detail: "Greptile hasn't reviewed a pull request here yet.",
          step: step("Install Greptile on this repo"),
        },
        {
          requirementId: "qa_section",
          status: "fail",
          detail: "CLAUDE.md on main has no “## QA” section.",
          step: null,
        },
        {
          requirementId: "demo_environment",
          status: "fail",
          detail: "No factory/DEMO.md on main.",
          step: null,
        },
      ],
      fixPrompt:
        "You are working in playola-radio/quick-interview-editor.\n\n…",
    },
  ];
  return body;
}

const allPass = (s: Json) =>
  s.catalog.requirements.map((r: Json) => pass(r.id));

const answer = (s: Json, over: Json = {}) => ({
  ...s.onboardResults[0],
  ...over,
});

const cannotOpen = (id: string) => ({
  id,
  outcome: "cannot_open",
  base: null,
  baseSha: null,
  checkedAt: null,
  checks: [],
  fixPrompt: null,
});

describe("parseSync", () => {
  describe("accepted", () => {
    it("accepts a push without requirements, repos or onboardResults, with no answers", () => {
      const parsed = parseSync(oldSync());
      assert.isNotNull(parsed);
      assert.deepEqual(parsed?.onboardResults, []);
      assert.notProperty(parsed?.catalog, "requirements");
      assert.notProperty(parsed?.snapshot, "repos");
    });

    it("accepts the contract's example with all three, keeping them as sent", () => {
      const body = newSync();
      const parsed = parseSync(body);
      assert.isNotNull(parsed);
      assert.deepEqual(parsed?.catalog, body.catalog);
      assert.deepEqual(parsed?.snapshot, body.snapshot);
      assert.deepEqual(parsed?.onboardResults, body.onboardResults);
    });

    it("accepts onboardResults: [] without requirements", () => {
      const body = oldSync();
      body.onboardResults = [];
      assert.deepEqual(parseSync(body)?.onboardResults, []);
    });

    it("accepts repos: [] and a repo not checked yet", () => {
      const body = newSync();
      body.snapshot.repos = [];
      assert.isNotNull(parseSync(body));
      const unchecked = newSync();
      Object.assign(unchecked.snapshot.repos[0], {
        baseSha: null,
        checkedAt: null,
        checks: [],
        fixPrompt: null,
      });
      assert.isNotNull(parseSync(unchecked));
    });

    it("accepts a not_added failing only a github check with fixPrompt: null", () => {
      const body = newSync();
      const checks = allPass(body);
      checks[1] = answer(body).checks[1];
      body.onboardResults = [answer(body, { checks, fixPrompt: null })];
      assert.isNotNull(parseSync(body));
    });

    it("accepts added with every check passing, and cannot_open with nothing", () => {
      const body = newSync();
      body.onboardResults = [
        answer(body, {
          checks: allPass(body),
          outcome: "added",
          fixPrompt: null,
        }),
        cannotOpen("00000000-0000-4000-8000-000000000001"),
      ];
      assert.isNotNull(parseSync(body));
    });
  });

  describe("rejected", () => {
    const r0 = (s: Json) => s.snapshot.repos[0];
    const req0 = (s: Json) => s.catalog.requirements[0];
    const c0 = (s: Json) => r0(s).checks[0];
    const a0 = (s: Json) => s.onboardResults[0];
    const added = (s: Json) =>
      answer(s, { outcome: "added", checks: allPass(s), fixPrompt: null });
    const requirement = (i: number) => ({
      id: `extra_${i}`,
      title: "T",
      description: "D",
      scope: "repo",
    });
    const repo = (i: number) => ({ ...r0(newSync()), repo: `owner/repo${i}` });
    const uuid = (n: number) =>
      `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

    const cases: Array<[string, (s: Json) => unknown]> = [
      // Requirements and repos travel together.
      [
        "repos without requirements",
        (s) => {
          delete s.catalog.requirements;
          delete s.onboardResults;
        },
      ],
      ["requirements without repos", (s) => delete s.snapshot.repos],
      ["requirements: []", (s) => (s.catalog.requirements = [])],
      [
        "a duplicate requirement id",
        (s) => (s.catalog.requirements[1].id = "marge_watson_push"),
      ],
      [
        "31 requirements",
        (s) =>
          s.catalog.requirements.push(
            ...Array.from({ length: 27 }, (_, i) => requirement(i)),
          ),
      ],
      ['a requirement id "QA section"', (s) => (req0(s).id = "QA section")],
      ['a scope "team"', (s) => (req0(s).scope = "team")],
      ["a 41-char title", (s) => (req0(s).title = "T".repeat(41))],
      ["an empty title", (s) => (req0(s).title = "")],
      [
        "a 301-char description",
        (s) => (req0(s).description = "D".repeat(301)),
      ],
      // Repos.
      [
        "a check naming an unknown requirement",
        (s) => (c0(s).requirementId = "branch_protection"),
      ],
      ["a duplicate check", (s) => r0(s).checks.push({ ...c0(s) })],
      ['a check status "skipped"', (s) => (c0(s).status = "skipped")],
      ["a fail with a null detail", (s) => (r0(s).checks[1].detail = null)],
      ["a 301-char detail", (s) => (c0(s).detail = "d".repeat(301))],
      [
        "a step on a repo requirement",
        (s) => (r0(s).checks[1].step = step("Add a QA section")),
      ],
      [
        "a step on a pass",
        (s) =>
          (r0(s).checks[0] = {
            ...pass("marge_watson_push"),
            step: step("Give access"),
          }),
      ],
      ["a github fail with step: null", (s) => (c0(s).step = null)],
      ["a step url that isn't https://", (s) => (c0(s).step.url = "http://x")],
      [
        "a 501-char step url",
        (s) => (c0(s).step.url = `https://${"u".repeat(493)}`),
      ],
      ["an 81-char step title", (s) => (c0(s).step.title = "t".repeat(81))],
      ["a 401-char step text", (s) => (c0(s).step.text = "t".repeat(401))],
      ["a 41-char linkLabel", (s) => (c0(s).step.linkLabel = "l".repeat(41))],
      [
        "a fixPrompt with no failing repo check",
        (s) => (r0(s).checks = [c0(s)]),
      ],
      [
        "a missing fixPrompt with a failing repo check",
        (s) => (r0(s).fixPrompt = null),
      ],
      [
        "an empty fixPrompt with a failing repo check",
        (s) => (r0(s).fixPrompt = ""),
      ],
      ["a 16,385-char fixPrompt", (s) => (r0(s).fixPrompt = "p".repeat(16385))],
      ['baseSha "9C1E7B2"', (s) => (r0(s).baseSha = "9C1E7B2")],
      ['baseSha "9c1e7b"', (s) => (r0(s).baseSha = "9c1e7b")],
      ["a 41-char baseSha", (s) => (r0(s).baseSha = "a".repeat(41))],
      ['checkedAt "yesterday"', (s) => (r0(s).checkedAt = "yesterday")],
      ["an empty base", (s) => (r0(s).base = "")],
      ["a 201-char base", (s) => (r0(s).base = "b".repeat(201))],
      ['repo "playola-radio-ios"', (s) => (r0(s).repo = "playola-radio-ios")],
      ['repo "a/b/c"', (s) => (r0(s).repo = "a/b/c")],
      ['repo "owner/.."', (s) => (r0(s).repo = "owner/..")],
      ['repo "owner/na me"', (s) => (r0(s).repo = "owner/na me")],
      [
        "a 101-char repo part",
        (s) => (r0(s).repo = `owner/${"n".repeat(101)}`),
      ],
      ["two entries for one repo", (s) => s.snapshot.repos.push({ ...r0(s) })],
      [
        "51 repos",
        (s) =>
          (s.snapshot.repos = Array.from({ length: 51 }, (_, i) => repo(i))),
      ],
      // Answers.
      [
        "answers without requirements",
        (s) => {
          delete s.catalog.requirements;
          delete s.snapshot.repos;
        },
      ],
      ["onboardResults: null", (s) => (s.onboardResults = null)],
      ["an upper-case answer id", (s) => (a0(s).id = ANSWER_ID.toUpperCase())],
      ["a duplicate answer id", (s) => s.onboardResults.push({ ...a0(s) })],
      [
        "21 answers",
        (s) =>
          (s.onboardResults = Array.from({ length: 21 }, (_, i) =>
            cannotOpen(uuid(i)),
          )),
      ],
      ['an outcome "rejected"', (s) => (a0(s).outcome = "rejected")],
      [
        "added with checks: []",
        (s) =>
          (s.onboardResults = [
            answer(s, { outcome: "added", checks: [], fixPrompt: null }),
          ]),
      ],
      [
        "added with a missing requirement",
        (s) => {
          const a = added(s);
          a.checks.pop();
          s.onboardResults = [a];
        },
      ],
      [
        "added with a fail",
        (s) => (s.onboardResults = [answer(s, { outcome: "added" })]),
      ],
      [
        "added with a fixPrompt",
        (s) => (s.onboardResults = [{ ...added(s), fixPrompt: "Fix it." }]),
      ],
      ["not_added with a missing requirement", (s) => a0(s).checks.shift()],
      [
        "not_added with all pass checks",
        (s) => Object.assign(a0(s), { checks: allPass(s), fixPrompt: null }),
      ],
      ["not_added with a null baseSha", (s) => (a0(s).baseSha = null)],
      ["not_added with a null checkedAt", (s) => (a0(s).checkedAt = null)],
      ["not_added with a null base", (s) => (a0(s).base = null)],
      [
        "not_added failing only a github check with a fixPrompt",
        (s) => {
          const checks = allPass(s);
          checks[1] = a0(s).checks[1];
          a0(s).checks = checks;
        },
      ],
      [
        "cannot_open with checks",
        (s) =>
          (s.onboardResults = [
            { ...cannotOpen(ANSWER_ID), checks: allPass(s) },
          ]),
      ],
      [
        "cannot_open with a base",
        (s) =>
          (s.onboardResults = [{ ...cannotOpen(ANSWER_ID), base: "main" }]),
      ],
    ];

    for (const [name, mutate] of cases) {
      it(`rejects ${name}`, () => {
        const body = newSync();
        mutate(body);
        assert.isNull(parseSync(body));
      });
    }
  });

  describe("owner answers", () => {
    const RESULT_ID = "7a2e3d9f-1c8b-4d66-8e2f-3b0c4a5d6e7f";
    const committed = (over: Json = {}) => ({
      id: RESULT_ID,
      outcome: "committed",
      branch: "factory/003-song-marker-suggestions/pr-2",
      commitSha: "a".repeat(40),
      committedAt: "2026-12-09T10:00:00.000Z",
      ...over,
    });
    const notWaiting = (over: Json = {}) => ({
      id: RESULT_ID,
      outcome: "not_waiting",
      branch: null,
      commitSha: null,
      committedAt: null,
      ...over,
    });
    const withBlocker = (blocker: unknown): Json => {
      const body = oldSync();
      body.catalog.statuses.push({
        key: "needs_you",
        label: "Needs you",
        shortLabel: "You",
        role: "attention",
      });
      body.snapshot.builds = [
        {
          runId: "98093cbb-16c0-43a9-b026-cc9b1d91c47a",
          repo: "playola-radio/playola",
          designNumber: "003",
          designName: "Song marker suggestions",
          status: "needs_you",
          stages: ["Implement"],
          currentStage: 0,
          reason: "Needs owner: pick one.",
          pr: { position: 1, total: 1, number: null, url: null },
          lastEventAt: "2026-11-21T18:34:04.801Z",
          ownerBlocker: blocker,
        },
      ];
      return body;
    };

    it("accepts a build with an ownerBlocker and keeps it", () => {
      const blocker = { design: "003-song-marker-suggestions", pr: 2 };
      const parsed = parseSync(withBlocker(blocker));
      assert.deepEqual(parsed?.snapshot.builds[0].ownerBlocker, blocker);
    });

    it("keeps the write-up an ownerBlocker carries", () => {
      const blocker = {
        design: "003-song-marker-suggestions",
        pr: 2,
        question: "**Pick one.**\n\n## Options\n\n- A\n- B",
      };
      const parsed = parseSync(withBlocker(blocker));
      assert.deepEqual(parsed?.snapshot.builds[0].ownerBlocker, blocker);
    });

    for (const [name, blocker] of [
      ["null", null],
      [
        "a question that is not text",
        { design: "003-song", pr: 1, question: 7 },
      ],
      [
        "a question longer than 100,000 characters",
        { design: "003-song", pr: 1, question: "x".repeat(100_001) },
      ],
      ["a design with no number", { design: "song", pr: 1 }],
      ["a design with a slash", { design: "003-a/b", pr: 1 }],
      ["a pr of 0", { design: "003-song", pr: 0 }],
      ["a pr that is not whole", { design: "003-song", pr: 1.5 }],
      ["a missing pr", { design: "003-song" }],
      ["a string", "003-song"],
    ] as const) {
      it(`refuses an ownerBlocker that is ${name}`, () => {
        assert.isNull(parseSync(withBlocker(blocker)));
      });
    }

    it("reads no answerResults as none", () => {
      assert.deepEqual(parseSync(oldSync())?.answerResults, []);
    });

    it("accepts both kinds of answerResults", () => {
      const body = oldSync();
      const other = notWaiting({ id: "8b3f4e0a-2d9c-4e77-9f30-4c1d5b6e7f80" });
      body.answerResults = [committed(), other];
      assert.deepEqual(parseSync(body)?.answerResults, [committed(), other]);
    });

    for (const [name, result] of [
      ["a bad id", committed({ id: "nope" })],
      ["an unknown outcome", committed({ outcome: "done" })],
      ["a short sha", committed({ commitSha: "abc123" })],
      ["an upper-case sha", committed({ commitSha: "A".repeat(40) })],
      ["no branch", committed({ branch: "" })],
      ["a branch over 200", committed({ branch: "b".repeat(201) })],
      ["a committedAt with no Z", committed({ committedAt: "2026-12-09" })],
      ["not_waiting with a branch", notWaiting({ branch: "x" })],
      ["not_waiting with a sha", notWaiting({ commitSha: "a".repeat(40) })],
      [
        "not_waiting with a time",
        notWaiting({ committedAt: "2026-12-09T10:00:00Z" }),
      ],
    ] as const) {
      it(`refuses an answerResult with ${name}`, () => {
        const body = oldSync();
        body.answerResults = [result];
        assert.isNull(parseSync(body));
      });
    }

    it("refuses duplicate ids, more than 20, and a non-array", () => {
      const dup = oldSync();
      dup.answerResults = [committed(), notWaiting()];
      assert.isNull(parseSync(dup));
      const many = oldSync();
      many.answerResults = Array.from({ length: 21 }, (_, i) =>
        notWaiting({
          id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
        }),
      );
      assert.isNull(parseSync(many));
      const notArray = oldSync();
      notArray.answerResults = {};
      assert.isNull(parseSync(notArray));
    });
  });
});
