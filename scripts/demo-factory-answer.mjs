#!/usr/bin/env node
// Plays the factory machine answering "Add a repo" checks and the owner's
// answers to a waiting build in the demo environment (factory/DEMO.md). Never
// part of the server or the build.
//
//   make demo-factory-answer
//     Pushes scripts/demo-seed.json, reads the add requests and owner answers
//     waiting in the reply, and pushes the seed again with one result per item.
//     An owner answer is reported as committed (a made-up branch and commit),
//     and its build as running again, no longer waiting.
//
//   ID=<check id> REPO=<owner/name> [GREPTILE=yes] make demo-factory-answer
//     Answers that one check directly (a late answer after "No answer").
//
// Which answer a repo gets: a repo named does-not-exist can't be opened; with
// "Greptile is installed" ticked it is added (and listed in Repos); otherwise
// it is not added, missing Greptile, the QA section and the demo environment.
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const SYNC_URL = "http://localhost:3030/v1/factory/sync";
const TOKEN = "demo-factory-token";
const SEED_TIME = Date.parse("2026-12-03T18:42:31.000Z");

/** The seed, with its repos' checkedAt times moved to now (as demo-env does). */
function freshSeed() {
  const seed = JSON.parse(
    readFileSync(new URL("./demo-seed.json", import.meta.url), "utf8"),
  );
  const shift = Date.now() - SEED_TIME;
  for (const repo of seed.snapshot.repos ?? []) {
    if (repo.checkedAt) {
      repo.checkedAt = new Date(
        Date.parse(repo.checkedAt) + shift,
      ).toISOString();
    }
  }
  return seed;
}

async function push(body) {
  const res = await fetch(SYNC_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (res.status === 204) return { onboardRequests: [], ownerAnswers: [] };
  if (res.status !== 200) {
    throw new Error(
      `The demo server answered HTTP ${res.status}: ${await res.text()}`,
    );
  }
  const reply = await res.json();
  return {
    onboardRequests: reply.onboardRequests ?? [],
    ownerAnswers: reply.ownerAnswers ?? [],
  };
}

const pass = (requirementId) => ({
  requirementId,
  status: "pass",
  detail: null,
  step: null,
});

const FAILS = {
  greptile: {
    detail:
      "You didn't tick “Greptile is installed”, and Greptile hasn't reviewed a pull request here yet.",
    step: (repo) => ({
      title: "Install Greptile on this repo",
      text: `In Greptile → Repositories, add ${repo}. Then check again and tick “Greptile is installed”.`,
      linkLabel: "Open Greptile",
      url: "https://app.greptile.com/repositories",
    }),
  },
  qa_section: {
    detail: "CLAUDE.md on main has “## Testing” but no “## QA” section.",
    step: () => null,
  },
  demo_environment: {
    detail: "No factory/DEMO.md on main.",
    step: () => null,
  },
};

function fixPrompt(repo) {
  return [
    `You are working in ${repo}, on a new branch cut from origin/main.`,
    "",
    "The Playola software factory checks every repo it builds in. This repo is missing 2 things. Add all of them in one pull request against main, then stop.",
    "",
    "1. QA section",
    "Add a “## QA” section to CLAUDE.md. Say how to run the tests and the linter, and how to record proof that a change works (screenshots or recordings saved under qa/ux/). CLAUDE.md already has a “## Testing” section; point to it rather than repeating it.",
    "",
    "2. Demo environment",
    "Add factory/DEMO.md. Give the one command that starts the app with demo data, safe to run on any machine, and say how to tell it is up.",
    "",
    "Read CLAUDE.md first and follow it. Run the tests and the linter before you push.",
  ].join("\n");
}

/** The factory's answer to one request, and what it says it did. */
function answerFor(request, requirements) {
  const { id, repo, greptileInstalled } = request;
  const name = repo.slice(repo.indexOf("/") + 1);
  if (name.toLowerCase() === "does-not-exist") {
    return {
      result: {
        id,
        outcome: "cannot_open",
        base: null,
        baseSha: null,
        checkedAt: null,
        checks: [],
        fixPrompt: null,
      },
      said: `${repo}: couldn't open`,
    };
  }
  const base = {
    base: "main",
    baseSha: randomBytes(20).toString("hex"),
    checkedAt: new Date().toISOString(),
  };
  if (greptileInstalled) {
    return {
      result: {
        id,
        outcome: "added",
        ...base,
        checks: requirements.map((r) => pass(r.id)),
        fixPrompt: null,
      },
      said: `${repo}: added`,
      added: {
        repo,
        ...base,
        checks: requirements.map((r) => pass(r.id)),
        fixPrompt: null,
      },
    };
  }
  const checks = requirements.map((r) => {
    const fail = FAILS[r.id];
    if (!fail) return pass(r.id);
    return {
      requirementId: r.id,
      status: "fail",
      detail: fail.detail,
      step: fail.step(repo),
    };
  });
  return {
    result: {
      id,
      outcome: "not_added",
      ...base,
      checks,
      fixPrompt: fixPrompt(repo),
    },
    said: `${repo}: not added, missing ${checks.filter((c) => c.status === "fail").length}`,
  };
}

/** What the factory reports once it has committed an owner answer. */
function committedResult(answer) {
  return {
    id: answer.id,
    outcome: "committed",
    branch: `factory/${answer.design}/pr-${answer.pr}`,
    commitSha: randomBytes(20).toString("hex"),
    committedAt: new Date().toISOString(),
  };
}

/** The answered builds pick up where they stopped, as in the real next report. */
function resumeAnswered(builds, ownerAnswers) {
  const answered = new Set(ownerAnswers.map((a) => a.runId));
  for (const build of builds) {
    if (!answered.has(build.runId)) continue;
    build.status = "running";
    build.reason = "Implementing.";
    delete build.ownerBlocker;
  }
}

async function main() {
  let requests;
  let ownerAnswers = [];
  if (process.env.ID) {
    if (!process.env.REPO) {
      throw new Error("Give REPO=<owner/name> with ID=<check id>.");
    }
    requests = [
      {
        id: process.env.ID,
        repo: process.env.REPO,
        greptileInstalled: /^(yes|y|true|1)$/i.test(process.env.GREPTILE ?? ""),
      },
    ];
  } else {
    ({ onboardRequests: requests, ownerAnswers } = await push(freshSeed()));
  }
  if (requests.length === 0 && ownerAnswers.length === 0) {
    console.log("No add requests or owner answers waiting.");
    return;
  }

  const seed = freshSeed();
  const requirements = seed.catalog.requirements;
  const answers = requests.map((r) => answerFor(r, requirements));
  seed.snapshot.repos = seed.snapshot.repos ?? [];
  for (const { added } of answers) {
    const known = seed.snapshot.repos.some(
      (r) => r.repo.toLowerCase() === added?.repo.toLowerCase(),
    );
    if (added && !known) seed.snapshot.repos.push(added);
  }
  seed.onboardResults = answers.map((a) => a.result);
  seed.answerResults = ownerAnswers.map(committedResult);
  resumeAnswered(seed.snapshot.builds, ownerAnswers);
  await push(seed);
  for (const { said } of answers) console.log(`Answered ${said}`);
  for (const { id, design, pr } of ownerAnswers) {
    console.log(`Committed owner answer ${id} to factory/${design}/pr-${pr}`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
