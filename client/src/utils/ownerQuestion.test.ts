import type { FactoryBuild } from "../Services/FactoryService";
import { decisionPrompt, withoutPreamble } from "./ownerQuestion";

const BRANCH = "factory/019-perf-load-testing/pr-2";
const HOW = `once it is handled, answer on marge saying what was done (or commit the design's Answers.md in the factory's worktree for ${BRANCH}): needs owner: `;
const BLOCKER = "a decision on how the perf copy gets current schedules";
const WRITE_UP = `**O${HOW.slice(1)}${BLOCKER}**\n\n---\n\n## Options\n\n- Copy prod\n\n---\n\n# The raw details\n\n## Where the work is\n\nBranch \`${BRANCH}\`, in the worktree \`/w/019\` on the factory's machine.`;

const build = (over: Partial<FactoryBuild> = {}): FactoryBuild => ({
  runId: "r1",
  repo: "playola-radio/playola",
  designNumber: "019",
  designName: "Perf load testing",
  status: "needs_you",
  stages: ["Implement", "Review gate", "PR open", "Reviewers", "Merge"],
  currentStage: 0,
  reason: `Needs you — ${HOW}${BLOCKER}`,
  pr: { position: 2, total: 3, number: null, url: null },
  lastEventAt: "2027-01-01T00:00:00.000Z",
  ownerBlocker: { design: "019-perf-load-testing", pr: 2, question: WRITE_UP },
  ...over,
});

describe("withoutPreamble", () => {
  test("drops the how-to-answer line from the list's reason and keeps the branch", () => {
    expect(withoutPreamble(`Needs you — ${HOW}${BLOCKER}`)).toEqual({
      text: "A decision on how the perf copy gets current schedules",
      branch: BRANCH,
    });
  });

  test("keeps the write-up's bold opening around what is left", () => {
    const { text } = withoutPreamble(WRITE_UP);
    expect(text.startsWith(`**A decision on how`)).toBe(true);
    expect(text).toContain("## Options");
  });

  test("drops the short openers older builds send", () => {
    expect(
      withoutPreamble("Needs you — needs owner: PostHog or Mixpanel?"),
    ).toEqual({
      text: "PostHog or Mixpanel?",
      branch: null,
    });
    expect(withoutPreamble("Needs you — the review gate is stuck.").text).toBe(
      "The review gate is stuck.",
    );
  });

  test("leaves other text as it is", () => {
    const text = "The review gate is stuck after 3 rounds.";
    expect(withoutPreamble(text)).toEqual({ text, branch: null });
  });
});

describe("decisionPrompt", () => {
  test("names the build and its write-up, without the preamble", () => {
    const prompt = decisionPrompt(build());
    expect(prompt).toContain("- Design: 019 Perf load testing");
    expect(prompt).toContain(
      "- Repo: playola-radio/playola (https://github.com/playola-radio/playola)",
    );
    expect(prompt).toContain("- Stage: Implement");
    expect(prompt).toContain("## Options\n\n- Copy prod");
    expect(prompt).not.toContain("once it is handled");
  });

  test("an unpushed branch says so, with no link", () => {
    const prompt = decisionPrompt(build());
    expect(prompt).toContain("- Pull request: 2 of 3 — not opened yet");
    expect(prompt).toContain(`- Branch: ${BRANCH} — not pushed to GitHub yet`);
    expect(prompt).not.toContain("/tree/");
  });

  test("once the pull request is open, the branch and PR link to GitHub", () => {
    const url = "https://github.com/playola-radio/playola/pull/901";
    const prompt = decisionPrompt(
      build({ pr: { position: 2, total: 3, number: 901, url } }),
    );
    expect(prompt).toContain(`- Pull request: 2 of 3 — ${url}`);
    expect(prompt).toContain(
      `- Branch: ${BRANCH} — https://github.com/playola-radio/playola/tree/${BRANCH}`,
    );
  });

  test("a write-up with no preamble finds the branch in its details", () => {
    const question = `**The review gate is stuck.**\n\nBranch \`${BRANCH}\`, in the worktree.`;
    const prompt = decisionPrompt(
      build({
        reason: "Needs you — the review gate is stuck.",
        ownerBlocker: { design: "019-perf-load-testing", pr: 2, question },
      }),
    );
    expect(prompt).toContain(`- Branch: ${BRANCH}`);
    expect(prompt).toContain("**The review gate is stuck.**");
  });

  test("with no write-up it falls back to the reason", () => {
    const prompt = decisionPrompt(
      build({ ownerBlocker: { design: "019-perf-load-testing", pr: 2 } }),
    );
    expect(prompt).toContain(`- Branch: ${BRANCH}`);
    expect(
      prompt.endsWith("A decision on how the perf copy gets current schedules"),
    ).toBe(true);
  });
});
