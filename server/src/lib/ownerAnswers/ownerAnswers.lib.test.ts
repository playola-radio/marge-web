import { assert } from "chai";
import { MemoryKV } from "../kv/index.js";
import {
  applyAnswerResults,
  newestAnswers,
  NO_ANSWER_MS,
  OWNER_ANSWERS_KEY,
  readAnswers,
  statusOf,
  viewOf,
  waitingAnswers,
  writeAnswers,
  type OwnerAnswer,
} from "./index.js";

const NOW = Date.parse("2026-12-09T16:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const RUN = uuid(900);

const answer = (n: number, over: Partial<OwnerAnswer> = {}): OwnerAnswer => ({
  id: uuid(n),
  runId: RUN,
  repo: "playola-radio/playola",
  design: "003-song-marker-suggestions",
  pr: 2,
  text: `Answer ${n}`,
  author: { name: "Owner", email: "owner@example.com" },
  sentAt: ago(0),
  result: null,
  ...over,
});

const committed = {
  outcome: "committed",
  branch: "factory/003-song-marker-suggestions/pr-2",
  commitSha: "a".repeat(40),
  committedAt: "2026-12-09T15:59:00.000Z",
} as const;
const notWaiting = {
  outcome: "not_waiting",
  branch: null,
  commitSha: null,
  committedAt: null,
} as const;

describe("ownerAnswers", () => {
  describe("storage", () => {
    it("reads nothing when nothing is stored", async () => {
      assert.deepEqual(await readAnswers(new MemoryKV(), NOW), []);
    });

    it("stores under factory:owner_answers for 7 days", async () => {
      const kv = new MemoryKV();
      const puts: [string, number | undefined][] = [];
      const put = kv.put.bind(kv);
      kv.put = async (key, value, ttl) => {
        puts.push([key, ttl]);
        return put(key, value, ttl);
      };
      await writeAnswers(kv, [answer(1)]);
      assert.deepEqual(puts, [[OWNER_ANSWERS_KEY, 7 * 24 * 60 * 60]]);
    });

    it("keeps the newest 20", async () => {
      const kv = new MemoryKV();
      await writeAnswers(
        kv,
        Array.from({ length: 25 }, (_, i) => answer(i + 1)),
      );
      const stored = await readAnswers(kv, NOW);
      assert.lengthOf(stored, 20);
      assert.strictEqual(stored[0].id, uuid(1));
    });

    it("drops answers sent more than 7 days ago", async () => {
      const kv = new MemoryKV();
      const week = 7 * 24 * 60 * 60 * 1000;
      await writeAnswers(kv, [
        answer(1, { sentAt: ago(week) }),
        answer(2, { sentAt: ago(week + 1000) }),
      ]);
      assert.deepEqual(
        (await readAnswers(kv, NOW)).map((a) => a.id),
        [uuid(1)],
      );
    });
  });

  describe("statusOf", () => {
    it("is sending until 15 minutes, then no_answer", () => {
      assert.strictEqual(statusOf(answer(1), NOW), "sending");
      const justUnder = answer(1, { sentAt: ago(NO_ANSWER_MS - 1) });
      assert.strictEqual(statusOf(justUnder, NOW), "sending");
      const at = answer(1, { sentAt: ago(NO_ANSWER_MS) });
      assert.strictEqual(statusOf(at, NOW), "no_answer");
    });

    it("is the result's outcome once there is one, however old", () => {
      const old = ago(NO_ANSWER_MS * 2);
      assert.strictEqual(
        statusOf(answer(1, { sentAt: old, result: committed }), NOW),
        "committed",
      );
      assert.strictEqual(
        statusOf(answer(1, { sentAt: old, result: notWaiting }), NOW),
        "not_waiting",
      );
    });
  });

  describe("applyAnswerResults", () => {
    it("writes a result onto its answer, even after 15 minutes", () => {
      const answers = [answer(1, { sentAt: ago(NO_ANSWER_MS * 2) })];
      assert.isTrue(
        applyAnswerResults(answers, [{ id: uuid(1), ...committed }]),
      );
      assert.deepEqual(answers[0].result, committed);
    });

    it("lets the first result win", () => {
      const answers = [answer(1)];
      applyAnswerResults(answers, [{ id: uuid(1), ...committed }]);
      assert.isFalse(
        applyAnswerResults(answers, [{ id: uuid(1), ...notWaiting }]),
      );
      assert.deepEqual(answers[0].result, committed);
    });

    it("ignores an id it does not have", () => {
      const answers = [answer(1)];
      assert.isFalse(
        applyAnswerResults(answers, [{ id: uuid(2), ...notWaiting }]),
      );
      assert.isNull(answers[0].result);
    });
  });

  describe("waitingAnswers", () => {
    it("lists answers still sending, oldest first, without result or repo", () => {
      const answers = [
        answer(1, { sentAt: ago(1000) }),
        answer(2, { sentAt: ago(5000) }),
        answer(3, { result: committed }),
        answer(4, { sentAt: ago(NO_ANSWER_MS) }),
      ];
      const waiting = waitingAnswers(answers, NOW);
      assert.deepEqual(
        waiting.map((a) => a.id),
        [uuid(2), uuid(1)],
      );
      assert.notProperty(waiting[0], "result");
      assert.notProperty(waiting[0], "repo");
      assert.deepEqual(Object.keys(waiting[0]).sort(), [
        "author",
        "design",
        "id",
        "pr",
        "runId",
        "sentAt",
        "text",
      ]);
    });
  });

  describe("viewOf", () => {
    it("has no links until committed", () => {
      const view = viewOf(answer(1), NOW);
      assert.include(view, {
        status: "sending",
        branchUrl: null,
        commitUrl: null,
      });
      assert.notProperty(view, "repo");
    });

    it("links the branch and the commit once committed", () => {
      const view = viewOf(answer(1, { result: committed }), NOW);
      assert.strictEqual(
        view.branchUrl,
        "https://github.com/playola-radio/playola/tree/factory/003-song-marker-suggestions/pr-2",
      );
      assert.strictEqual(
        view.commitUrl,
        `https://github.com/playola-radio/playola/commit/${"a".repeat(40)}`,
      );
    });
  });

  describe("newestAnswers", () => {
    const OTHER = uuid(901);

    it("gives each run its latest-sent answer, whatever the stored order", () => {
      const answers = [
        answer(1, { sentAt: ago(5000) }),
        answer(2, { sentAt: ago(1000) }),
        answer(3, { runId: OTHER, sentAt: ago(9000), result: committed }),
        answer(4, { sentAt: ago(3000) }),
      ];
      assert.deepEqual(newestAnswers(answers, new Set([RUN, OTHER]), NOW), {
        [RUN]: viewOf(answers[1], NOW),
        [OTHER]: viewOf(answers[2], NOW),
      });
    });

    it("skips runs not asked for, and gives no key to a run with no answers", () => {
      assert.deepEqual(newestAnswers([answer(1)], new Set([OTHER]), NOW), {});
    });

    it("reports no_answer for an answer sent 15 minutes ago", () => {
      const late = answer(1, { sentAt: ago(NO_ANSWER_MS) });
      const newest = newestAnswers([late], new Set([RUN]), NOW);
      assert.strictEqual(newest[RUN].status, "no_answer");
    });
  });
});
