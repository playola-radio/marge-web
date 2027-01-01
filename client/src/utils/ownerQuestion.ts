import type { FactoryBuild } from "../Services/FactoryService";

// The factory opens an owner blocker with "Needs you", how to answer it and
// "needs owner:", which the chip and marge's own answer box already say. Any
// of the three may be there; the how-to part names the build's branch.
const OPENERS =
  /^(\*\*)?(Needs you — )?(once it is handled, answer on marge saying what was done \(or commit the design's Answers\.md in the factory's worktree for ([^\s)]+)\):\s*)?(needs owner:\s*)?/i;
const BRANCH_IN_DETAILS = /^Branch `([^`]+)`/m;

const capitalize = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

/** The factory's text without its how-to-answer preamble, and the branch the preamble named. */
export function withoutPreamble(text: string): {
  text: string;
  branch: string | null;
} {
  const match = OPENERS.exec(text);
  if (!match || !(match[2] || match[3] || match[5])) {
    return { text, branch: null };
  }
  const rest = capitalize(text.slice(match[0].length));
  return { text: (match[1] ?? "") + rest, branch: match[4] ?? null };
}

function branchOf(build: FactoryBuild, question: string): string | null {
  return (
    withoutPreamble(question).branch ??
    withoutPreamble(build.reason).branch ??
    BRANCH_IN_DETAILS.exec(question)?.[1] ??
    null
  );
}

/**
 * A prompt to paste into an assistant: what the build is, where its work is,
 * and the factory's full write-up. The branch only links to GitHub once its
 * pull request is open, since that is when the factory pushes it.
 */
export function decisionPrompt(build: FactoryBuild): string {
  const question = build.ownerBlocker?.question ?? build.reason;
  const branch = branchOf(build, question);
  const pushed = build.pr.url !== null;
  const repoUrl = `https://github.com/${build.repo}`;
  const facts = [
    `- Design: ${build.designNumber} ${build.designName}`,
    `- Repo: ${build.repo} (${repoUrl})`,
    `- Pull request: ${build.pr.position} of ${build.pr.total}${
      pushed ? ` — ${build.pr.url}` : " — not opened yet"
    }`,
    branch &&
      `- Branch: ${branch}${
        pushed
          ? ` — ${repoUrl}/tree/${branch}`
          : " — not pushed to GitHub yet; the work is only on the factory's machine"
      }`,
    `- Stage: ${build.stages[build.currentStage] ?? "unknown"}`,
  ].filter(Boolean);

  return [
    "A software factory that builds designs into pull requests has stopped and needs a decision from me before it can go on.",
    "Read its write-up below, then tell me which option you recommend and why, and draft the answer I should send back to it. Ask me first if something you need to decide is missing. The answer is committed to git on the build's branch, so it must not contain secrets.",
    facts.join("\n"),
    "# The factory's write-up",
    withoutPreamble(question).text,
  ].join("\n\n");
}
