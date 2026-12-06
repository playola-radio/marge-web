import { assert } from "chai";
import { MemoryKV } from "../kv/index.js";
import type { OnboardResult } from "../factorySync/index.js";
import {
  applyAnswers,
  findWaiting,
  missingOf,
  NO_ANSWER_MS,
  ONBOARD_REQUESTS_KEY,
  outcomeOf,
  parseRepoAddress,
  readRequests,
  REQUESTS_TTL_SECONDS,
  waitingRequests,
  writeRequests,
  type OnboardRequest,
} from "./index.js";

const NOW = Date.parse("2026-12-03T16:41:20.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const request = (n: number, over: Partial<OnboardRequest> = {}) =>
  ({
    id: uuid(n),
    repo: `playola-radio/repo-${n}`,
    greptileInstalled: false,
    sentAt: ago(0),
    result: null,
    ...over,
  }) as OnboardRequest;

const check = (requirementId: string, status: "pass" | "fail") => ({
  requirementId,
  status,
  detail: status === "fail" ? "Missing." : null,
  step: null,
});

const notAdded: Omit<OnboardResult, "id"> = {
  outcome: "not_added",
  base: "main",
  baseSha: "7d41c0e",
  checkedAt: "2026-12-03T16:41:52.000Z",
  checks: [
    check("marge_watson_push", "pass"),
    check("qa_section", "fail"),
    check("demo_environment", "fail"),
  ],
  fixPrompt: "Fix it.",
};

const cannotOpen: Omit<OnboardResult, "id"> = {
  outcome: "cannot_open",
  base: null,
  baseSha: null,
  checkedAt: null,
  checks: [],
  fixPrompt: null,
};

describe("parseRepoAddress", () => {
  for (const address of [
    "owner/name",
    "github.com/owner/name",
    "https://www.github.com/owner/name/",
    "https://github.com/owner/name.git",
    "https://github.com/owner/name.git/",
    "https://github.com/owner/name/tree/main",
    "https://github.com/owner/name?tab=readme",
    "http://GitHub.com/owner/name#readme",
    "owner/name.git/",
    "owner/name/",
    "  owner/name  ",
  ]) {
    it(`reads "${address}" as owner/name`, () => {
      assert.strictEqual(parseRepoAddress(address), "owner/name");
    });
  }

  it("keeps the case and the characters GitHub allows", () => {
    assert.strictEqual(
      parseRepoAddress("Playola-Radio/quick_interview.editor"),
      "Playola-Radio/quick_interview.editor",
    );
  });

  for (const address of [
    "name",
    "owner/",
    "owner/name/extra",
    "gitlab.com/owner/name",
    "https://gitlab.com/owner",
    "https://owner/name",
    "www.gitlab.com/owner/name",
    "www.github.com/owner",
    "./name",
    "owner/..",
    "owner/na me",
    `owner/${"n".repeat(101)}`,
    "",
    "   ",
  ]) {
    it(`refuses "${address}"`, () => {
      assert.isNull(parseRepoAddress(address));
    });
  }

  it("refuses anything that isn't a string", () => {
    for (const value of [undefined, null, 42, { repo: "owner/name" }]) {
      assert.isNull(parseRepoAddress(value));
    }
  });
});

describe("onboard requests", () => {
  describe("outcomeOf", () => {
    it("is checking at 14 min 59 s and no_answer at 15 min", () => {
      assert.strictEqual(
        outcomeOf(request(1, { sentAt: ago(NO_ANSWER_MS - 1000) }), NOW),
        "checking",
      );
      assert.strictEqual(
        outcomeOf(request(1, { sentAt: ago(NO_ANSWER_MS) }), NOW),
        "no_answer",
      );
    });

    it("is the factory's outcome once answered, however old", () => {
      const r = request(1, { sentAt: ago(NO_ANSWER_MS * 4), result: notAdded });
      assert.strictEqual(outcomeOf(r, NOW), "not_added");
    });
  });

  describe("applyAnswers", () => {
    it("writes an answer arriving after 15 minutes", () => {
      const requests = [request(1, { sentAt: ago(NO_ANSWER_MS + 60_000) })];
      assert.isTrue(applyAnswers(requests, [{ id: uuid(1), ...notAdded }]));
      assert.deepEqual(requests[0].result, notAdded);
      assert.strictEqual(outcomeOf(requests[0], NOW), "not_added");
    });

    it("keeps the first answer", () => {
      const requests = [request(1, { result: notAdded })];
      assert.isFalse(applyAnswers(requests, [{ id: uuid(1), ...cannotOpen }]));
      assert.deepEqual(requests[0].result, notAdded);
    });

    it("skips an unknown id and answers the rest", () => {
      const requests = [request(1), request(2)];
      assert.isFalse(applyAnswers(requests, [{ id: uuid(9), ...cannotOpen }]));
      assert.isTrue(
        applyAnswers(requests, [
          { id: uuid(9), ...cannotOpen },
          { id: uuid(2), ...cannotOpen },
        ]),
      );
      assert.isNull(requests[0].result);
      assert.deepEqual(requests[1].result, cannotOpen);
    });
  });

  describe("missingOf", () => {
    it("counts fail checks only when not added", () => {
      assert.strictEqual(missingOf(request(1, { result: notAdded })), 2);
      assert.strictEqual(missingOf(request(1, { result: cannotOpen })), 0);
      assert.strictEqual(missingOf(request(1)), 0);
      const added = {
        ...notAdded,
        outcome: "added" as const,
        checks: [check("qa_section", "fail")],
      };
      assert.strictEqual(missingOf(request(1, { result: added })), 0);
    });
  });

  describe("waitingRequests and findWaiting", () => {
    const requests = () => [
      request(1, { sentAt: ago(1_000) }),
      request(2, { sentAt: ago(60_000), greptileInstalled: true }),
      request(3, { sentAt: ago(120_000), result: cannotOpen }),
      request(4, { sentAt: ago(NO_ANSWER_MS) }),
    ];

    it("lists unanswered requests under 15 minutes old, oldest first", () => {
      assert.deepEqual(waitingRequests(requests(), NOW), [
        {
          id: uuid(2),
          repo: "playola-radio/repo-2",
          greptileInstalled: true,
          sentAt: ago(60_000),
        },
        {
          id: uuid(1),
          repo: "playola-radio/repo-1",
          greptileInstalled: false,
          sentAt: ago(1_000),
        },
      ]);
    });

    it("finds a waiting request for the repo whatever its case", () => {
      assert.strictEqual(
        findWaiting(requests(), "PLAYOLA-radio/Repo-2", NOW)?.id,
        uuid(2),
      );
      assert.isUndefined(findWaiting(requests(), "playola-radio/repo-3", NOW));
      assert.isUndefined(findWaiting(requests(), "playola-radio/repo-4", NOW));
    });
  });

  describe("readRequests and writeRequests", () => {
    it("reads [] when the row is missing", async () => {
      assert.deepEqual(await readRequests(new MemoryKV(), NOW), []);
    });

    it("keeps the first 20, newest first, for 7 days", async () => {
      const kv = new MemoryKV();
      const puts: number[] = [];
      const put = kv.put.bind(kv);
      kv.put = async (key, val, ttl) => {
        assert.strictEqual(key, ONBOARD_REQUESTS_KEY);
        puts.push(ttl);
        await put(key, val, ttl);
      };
      const list = Array.from({ length: 21 }, (_, i) =>
        request(i + 1, { sentAt: ago(i * 1000) }),
      );
      await writeRequests(kv, list);
      assert.deepEqual(puts, [REQUESTS_TTL_SECONDS]);
      assert.strictEqual(REQUESTS_TTL_SECONDS, 7 * 24 * 60 * 60);
      assert.deepEqual(await readRequests(kv, NOW), list.slice(0, 20));
    });

    it("drops a request 7 days and one second old on read", async () => {
      const kv = new MemoryKV();
      const week = REQUESTS_TTL_SECONDS * 1000;
      const kept = request(1, { sentAt: ago(week) });
      await writeRequests(kv, [kept, request(2, { sentAt: ago(week + 1000) })]);
      assert.deepEqual(await readRequests(kv, NOW), [kept]);
    });
  });
});
