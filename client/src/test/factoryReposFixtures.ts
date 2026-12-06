import type {
  Requirement,
  RequirementCheck,
  ReposResponse,
  WatchedRepo,
} from "../Services/FactoryService";

export const SERVER_NOW = "2026-12-03T18:42:43.000Z";
export const SEC = 1000;
export const MIN = 60 * SEC;
export const ago = (ms: number) =>
  new Date(Date.parse(SERVER_NOW) - ms).toISOString();

export const requirements = (): Requirement[] => [
  {
    id: "marge_watson_push",
    title: "Push access",
    description: "marge-watson can push branches and open pull requests.",
    scope: "github",
  },
  {
    id: "greptile",
    title: "Greptile",
    description: "Greptile reviews every pull request.",
    scope: "github",
  },
  {
    id: "agent_instructions",
    title: "Agent instructions",
    description:
      "CLAUDE.md or AGENTS.md at the root tells agents how to work in this repo.",
    scope: "repo",
  },
  {
    id: "qa_section",
    title: "QA section",
    description:
      "A “## QA” section in CLAUDE.md or AGENTS.md: how to run the tests and the linter, and how to record proof a change works.",
    scope: "repo",
  },
  {
    id: "demo_environment",
    title: "Demo env",
    description:
      "factory/DEMO.md says how to start the app with demo data in one command.",
    scope: "repo",
  },
  {
    id: "design_canvas",
    title: "Design canvas",
    description: "A design/*.pen canvas where the design step draws screens.",
    scope: "repo",
  },
];

const ALL = requirements().map((r) => r.id);

export const pass = (requirementId: string): RequirementCheck => ({
  requirementId,
  status: "pass",
  detail: null,
  step: null,
});

const DETAILS: Record<string, string> = {
  marge_watson_push: "marge-watson can read this repo but can't push to it.",
  greptile: "Greptile hasn't reviewed a pull request here yet.",
  agent_instructions: "No CLAUDE.md or AGENTS.md at the root of main.",
  qa_section: "CLAUDE.md on develop has no “## QA” section.",
  demo_environment: "No factory/DEMO.md on develop.",
  design_canvas: "No .pen file under design/ on develop.",
};

export const fail = (requirementId: string, repo = ""): RequirementCheck => ({
  requirementId,
  status: "fail",
  detail: DETAILS[requirementId],
  step:
    requirementId === "marge_watson_push"
      ? {
          title: "Give marge-watson write access",
          text: "Settings → Collaborators and teams → Add people → marge-watson, role Write. Then accept the invite as marge-watson.",
          linkLabel: "Open collaborator settings",
          url: `https://github.com/${repo}/settings/access`,
        }
      : requirementId === "greptile"
        ? {
            title: "Install Greptile on this repo",
            text: "In Greptile → Repositories, add this repo.",
            linkLabel: "Open Greptile",
            url: "https://app.greptile.com/repositories",
          }
        : null,
});

export const PROMPT_LINES = Array.from(
  { length: 30 },
  (_, i) => `Line ${i + 1} of the prompt.`,
).join("\n");

export function watched(
  name: string,
  failing: string[],
  overrides: Partial<WatchedRepo> = {},
  checked: string[] = ALL,
): WatchedRepo {
  const repo = `playola-radio/${name}`;
  return {
    repo,
    base: "develop",
    baseSha: "9c03e7b",
    checkedAt: ago(3 * MIN),
    checks: checked.map((id) =>
      failing.includes(id) ? fail(id, repo) : pass(id),
    ),
    fixPrompt: failing.some((id) =>
      [
        "agent_instructions",
        "qa_section",
        "demo_environment",
        "design_canvas",
      ].includes(id),
    )
      ? `You are working in ${repo}.\n${PROMPT_LINES}`
      : null,
    ...overrides,
  };
}

export const repos = (): WatchedRepo[] => [
  watched("playola", []),
  watched("playola-radio-ios", ["marge_watson_push", "qa_section"]),
  watched(
    "playola-radio-android",
    ["qa_section", "demo_environment", "design_canvas"],
    { baseSha: "4f2a91c", checkedAt: ago(5 * MIN) },
  ),
  watched("marge-web", ["agent_instructions", "qa_section"], {
    base: "main",
    checkedAt: ago(1 * MIN),
  }),
  watched(
    "factory",
    ["agent_instructions", "qa_section", "demo_environment"],
    { base: "main", checkedAt: ago(6 * MIN) },
    ALL.filter((id) => id !== "design_canvas"),
  ),
];

export function reposResponse(
  overrides: Partial<ReposResponse> = {},
): ReposResponse {
  return {
    requirements: requirements(),
    repos: repos(),
    recentChecks: [],
    receivedAt: ago(12 * SEC),
    serverNow: SERVER_NOW,
    ...overrides,
  };
}

export const notConnected = (): ReposResponse => ({
  requirements: null,
  repos: null,
  recentChecks: [],
  receivedAt: ago(20 * MIN),
  serverNow: SERVER_NOW,
});
