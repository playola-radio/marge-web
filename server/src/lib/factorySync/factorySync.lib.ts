// The body the factory machine pushes to POST /v1/factory/sync (ApiContract.md).

export interface FactoryStatus {
  key: string;
  label: string;
  shortLabel: string;
  role: string;
  [extra: string]: unknown;
}

export interface FactoryRequirement {
  id: string;
  title: string;
  description: string;
  scope: "repo" | "github";
}

export interface FactoryCatalog {
  statuses: FactoryStatus[];
  requirements?: FactoryRequirement[];
  [extra: string]: unknown;
}

export interface RequirementStep {
  title: string;
  text: string;
  linkLabel: string;
  url: string;
}

export interface RequirementCheck {
  requirementId: string;
  status: "pass" | "fail";
  detail: string | null;
  step: RequirementStep | null;
}

export interface RepoChecks {
  base: string;
  baseSha: string | null;
  checkedAt: string | null;
  checks: RequirementCheck[];
  fixPrompt: string | null;
}

export type WatchedRepo = RepoChecks & { repo: string };

/** The factory's answer to an add request; every check field is null on `cannot_open`. */
export type OnboardResult = {
  id: string;
  outcome: "added" | "not_added" | "cannot_open";
  base: string | null;
  baseSha: string | null;
  checkedAt: string | null;
  checks: RequirementCheck[];
  fixPrompt: string | null;
};

export interface OwnerBlocker {
  design: string;
  pr: number;
  /** The factory's full write-up of what it needs, in Markdown. */
  question?: string;
}

/** The longest write-up the factory sends for one build. */
const MAX_QUESTION_CHARS = 100_000;

export type AnswerResult = { id: string } & (
  | {
      outcome: "committed";
      branch: string;
      commitSha: string;
      committedAt: string;
    }
  | {
      outcome: "not_waiting";
      branch: null;
      commitSha: null;
      committedAt: null;
    }
);

export interface FactoryBuild {
  runId: string;
  repo: string;
  designNumber: string;
  designName: string;
  status: string;
  stages: string[];
  currentStage: number;
  reason: string;
  pr: {
    position: number;
    total: number;
    number: number | null;
    url: string | null;
  };
  lastEventAt: string;
  ownerBlocker?: OwnerBlocker;
  [extra: string]: unknown;
}

export interface FactorySnapshot {
  builds: FactoryBuild[];
  counts: { upNext: number; planNotFinished: number; done: number };
  repos?: WatchedRepo[];
  [extra: string]: unknown;
}

export interface FactoryEvent {
  id: string;
  runId: string;
  at: string;
  repo: string;
  design: string;
  pr: number | null;
  type: string;
  details: Record<string, unknown>;
  artifactId: string | null;
}

export interface FactoryArtifact {
  id: string;
  kind: string;
  at: string;
  body: Record<string, unknown>;
}

export interface SyncBody {
  catalog: FactoryCatalog;
  snapshot: FactorySnapshot;
  events: FactoryEvent[];
  artifacts: FactoryArtifact[];
  onboardResults: OnboardResult[];
  answerResults: AnswerResult[];
}

export const FACTORY_SNAPSHOT_KEY = "factory:snapshot";
export const FACTORY_SNAPSHOT_TTL_SECONDS = 365 * 24 * 60 * 60;

const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STATUS_KEY = /^[a-z][a-z0-9_]{0,39}$/;
const BASE_SHA = /^[0-9a-f]{7,40}$/;
export const REPO_PART = /^[A-Za-z0-9_.-]{1,100}$/;
const DESIGN_NUMBER = /^\d{3}$/;
const DESIGN_FOLDER = /^\d{3}-[A-Za-z0-9._-]{1,116}$/;
const COMMIT_SHA = /^[0-9a-f]{40}$/;
const MAX_ARTIFACT_BODY_BYTES = 262144;

/** An ISO 8601 UTC time ending `Z` that names a real calendar moment. */
export function isUtcTime(value: unknown): value is string {
  if (typeof value !== "string" || !UTC_TIME.test(value)) return false;
  const t = Date.parse(value);
  // Month 13 or hour 25 parse to NaN; 30 February rolls into March and fails the round trip.
  return (
    Number.isFinite(t) &&
    new Date(t).toISOString().slice(0, 19) === value.slice(0, 19)
  );
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

type Obj = Record<string, unknown>;

export function isPlainObject(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= max;
}

function isInt(value: unknown, min: number): value is number {
  return Number.isInteger(value) && (value as number) >= min;
}

function isArray(value: unknown, min: number, max: number): value is unknown[] {
  return Array.isArray(value) && value.length >= min && value.length <= max;
}

function allUnique(values: unknown[]): boolean {
  return new Set(values).size === values.length;
}

function isCatalog(catalog: unknown): catalog is FactoryCatalog {
  if (!isPlainObject(catalog)) return false;
  const { statuses } = catalog;
  if (!isArray(statuses, 1, 20)) return false;
  const valid = statuses.every(
    (s) =>
      isPlainObject(s) &&
      typeof s.key === "string" &&
      STATUS_KEY.test(s.key) &&
      isText(s.label, 30) &&
      isText(s.shortLabel, 12) &&
      isText(s.role, 20),
  );
  return valid && allUnique(statuses.map((s) => (s as Obj).key));
}

function isBuildPr(pr: unknown): boolean {
  if (!isPlainObject(pr)) return false;
  if (!isInt(pr.position, 1) || !isInt(pr.total, 1) || pr.position > pr.total)
    return false;
  if (pr.number === null && pr.url === null) return true;
  return (
    isInt(pr.number, 1) &&
    typeof pr.url === "string" &&
    pr.url.startsWith("https://")
  );
}

function isOwnerBlocker(value: unknown): boolean {
  return (
    isPlainObject(value) &&
    typeof value.design === "string" &&
    DESIGN_FOLDER.test(value.design) &&
    isInt(value.pr, 1) &&
    (value.question === undefined ||
      (typeof value.question === "string" &&
        value.question.length <= MAX_QUESTION_CHARS))
  );
}

function isBuild(b: unknown, statusKeys: Set<unknown>): boolean {
  if (!isPlainObject(b)) return false;
  return (
    isUuid(b.runId) &&
    isText(b.repo, 200) &&
    typeof b.designNumber === "string" &&
    DESIGN_NUMBER.test(b.designNumber) &&
    isText(b.designName, 120) &&
    statusKeys.has(b.status) &&
    isArray(b.stages, 1, 10) &&
    b.stages.every((stage) => isText(stage, Infinity)) &&
    isInt(b.currentStage, 0) &&
    b.currentStage < b.stages.length &&
    typeof b.reason === "string" &&
    b.reason.length <= 300 &&
    isBuildPr(b.pr) &&
    isUtcTime(b.lastEventAt) &&
    (b.ownerBlocker === undefined || isOwnerBlocker(b.ownerBlocker))
  );
}

function isSnapshot(
  snapshot: unknown,
  catalog: FactoryCatalog,
): snapshot is FactorySnapshot {
  if (!isPlainObject(snapshot)) return false;
  const { builds, counts } = snapshot;
  const statusKeys = new Set(catalog.statuses.map((s) => s.key));
  if (!isArray(builds, 0, 50) || !builds.every((b) => isBuild(b, statusKeys)))
    return false;
  if (!allUnique(builds.map((b) => (b as Obj).runId))) return false;
  return (
    isPlainObject(counts) &&
    isInt(counts.upNext, 0) &&
    isInt(counts.planNotFinished, 0) &&
    isInt(counts.done, 0)
  );
}

function parseArtifacts(artifacts: unknown): FactoryArtifact[] | null {
  if (!isArray(artifacts, 0, 50)) return null;
  const parsed: FactoryArtifact[] = [];
  for (const a of artifacts) {
    if (!isPlainObject(a)) return null;
    const { id, kind, at, body } = a;
    if (
      !isUuid(id) ||
      !isText(kind, 40) ||
      !isUtcTime(at) ||
      !isPlainObject(body)
    )
      return null;
    if (
      Buffer.byteLength(JSON.stringify(body), "utf8") > MAX_ARTIFACT_BODY_BYTES
    )
      return null;
    parsed.push({ id, kind, at, body });
  }
  return allUnique(parsed.map((a) => a.id)) ? parsed : null;
}

function parseEvents(
  events: unknown,
  artifactIds: Set<string>,
): FactoryEvent[] | null {
  if (!isArray(events, 0, 500)) return null;
  const parsed: FactoryEvent[] = [];
  for (const e of events) {
    if (!isPlainObject(e)) return null;
    const { id, runId, at, repo, design, type } = e;
    const pr = e.pr ?? null;
    const details = e.details === undefined ? {} : e.details;
    const artifactId = e.artifactId ?? null;
    if (
      !isUuid(id) ||
      !isUuid(runId) ||
      !isUtcTime(at) ||
      !isText(repo, 200) ||
      !isText(design, 200) ||
      !isText(type, 60) ||
      !(pr === null || isInt(pr, 1)) ||
      !isPlainObject(details) ||
      !(
        artifactId === null ||
        (typeof artifactId === "string" && artifactIds.has(artifactId))
      )
    ) {
      return null;
    }
    parsed.push({ id, runId, at, repo, design, pr, type, details, artifactId });
  }
  return allUnique(parsed.map((e) => e.id)) ? parsed : null;
}

/** One part of `owner/name`: GitHub's characters, and never `.` or `..`. */
export function isRepoPart(value: string): boolean {
  return REPO_PART.test(value) && value !== "." && value !== "..";
}

/** `owner/name`: exactly one `/`, both parts valid repo parts. */
export function isRepo(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const parts = value.split("/");
  return parts.length === 2 && parts.every(isRepoPart);
}

function isRequirements(list: unknown): list is FactoryRequirement[] {
  if (!isArray(list, 1, 30)) return false;
  const valid = list.every(
    (r) =>
      isPlainObject(r) &&
      typeof r.id === "string" &&
      STATUS_KEY.test(r.id) &&
      isText(r.title, 40) &&
      isText(r.description, 300) &&
      (r.scope === "repo" || r.scope === "github"),
  );
  return valid && allUnique(list.map((r) => (r as Obj).id));
}

function isStep(step: unknown): boolean {
  return (
    isPlainObject(step) &&
    isText(step.title, 80) &&
    isText(step.text, 400) &&
    isText(step.linkLabel, 40) &&
    typeof step.url === "string" &&
    step.url.startsWith("https://") &&
    step.url.length <= 500
  );
}

type Scopes = Map<string, FactoryRequirement["scope"]>;

function isCheck(check: unknown, scopes: Scopes): check is RequirementCheck {
  if (!isPlainObject(check)) return false;
  const { requirementId, status, detail, step } = check;
  if (typeof requirementId !== "string" || !scopes.has(requirementId))
    return false;
  if (status !== "pass" && status !== "fail") return false;
  const detailOk =
    detail === null
      ? status === "pass"
      : typeof detail === "string" && detail.length <= 300;
  if (!detailOk) return false;
  const needsStep = status === "fail" && scopes.get(requirementId) === "github";
  return needsStep ? isStep(step) : step === null;
}

/**
 * One repo's checks, as `snapshot.repos` and the answers carry them. With
 * `allowNull`, `baseSha` and `checkedAt` may be `null` (a repo not checked yet).
 */
function isRepoChecks(
  value: unknown,
  requirements: FactoryRequirement[],
  { allowNull }: { allowNull: boolean },
): value is RepoChecks {
  if (!isPlainObject(value)) return false;
  const { base, baseSha, checkedAt, checks, fixPrompt } = value;
  if (!isText(base, 200)) return false;
  const shaOk =
    (allowNull && baseSha === null) ||
    (typeof baseSha === "string" && BASE_SHA.test(baseSha));
  const timeOk = (allowNull && checkedAt === null) || isUtcTime(checkedAt);
  if (!shaOk || !timeOk) return false;
  const scopes: Scopes = new Map(requirements.map((r) => [r.id, r.scope]));
  if (!isArray(checks, 0, 30) || !checks.every((c) => isCheck(c, scopes)))
    return false;
  if (!allUnique(checks.map((c) => c.requirementId))) return false;
  const repoFails = checks.some(
    (c) => c.status === "fail" && scopes.get(c.requirementId) === "repo",
  );
  return repoFails ? isText(fixPrompt, 16384) : fixPrompt === null;
}

function isRepos(
  repos: unknown,
  requirements: FactoryRequirement[],
): repos is WatchedRepo[] {
  if (!isArray(repos, 0, 50)) return false;
  const valid = repos.every(
    (r) =>
      isPlainObject(r) &&
      isRepo(r.repo) &&
      isRepoChecks(r, requirements, { allowNull: true }),
  );
  return valid && allUnique(repos.map((r) => (r as Obj).repo));
}

function isOnboardResult(
  value: unknown,
  requirements: FactoryRequirement[],
): value is OnboardResult {
  if (!isPlainObject(value) || !isUuid(value.id)) return false;
  const { outcome } = value;
  if (outcome === "cannot_open") {
    return (
      value.base === null &&
      value.baseSha === null &&
      value.checkedAt === null &&
      value.fixPrompt === null &&
      isArray(value.checks, 0, 0)
    );
  }
  if (outcome !== "added" && outcome !== "not_added") return false;
  if (!isRepoChecks(value, requirements, { allowNull: false })) return false;
  // Unique and each one known, so as many checks as requirements is one each.
  if (value.checks.length !== requirements.length) return false;
  const fails = value.checks.filter((c) => c.status === "fail").length;
  return outcome === "added" ? fails === 0 : fails > 0;
}

function parseOnboardResults(
  results: unknown,
  requirements: FactoryRequirement[] | undefined,
): OnboardResult[] | null {
  if (results === undefined) return [];
  if (!isArray(results, 0, 20)) return null;
  if (!results.length) return [];
  if (!requirements) return null;
  if (!results.every((r) => isOnboardResult(r, requirements))) return null;
  return allUnique(results.map((r) => r.id)) ? results : null;
}

function isAnswerResult(value: unknown): value is AnswerResult {
  if (!isPlainObject(value) || !isUuid(value.id)) return false;
  const { outcome, branch, commitSha, committedAt } = value;
  if (outcome === "not_waiting") {
    return branch === null && commitSha === null && committedAt === null;
  }
  return (
    outcome === "committed" &&
    isText(branch, 200) &&
    typeof commitSha === "string" &&
    COMMIT_SHA.test(commitSha) &&
    isUtcTime(committedAt)
  );
}

function parseAnswerResults(results: unknown): AnswerResult[] | null {
  if (results === undefined) return [];
  if (!isArray(results, 0, 20) || !results.every(isAnswerResult)) return null;
  return allUnique(results.map((r) => (r as AnswerResult).id))
    ? (results as AnswerResult[])
    : null;
}

/**
 * Checks a sync body against every rule in ApiContract.md. Returns `null` when
 * any rule breaks. `catalog` and `snapshot` are kept exactly as sent (unknown
 * fields included); events and artifacts are rebuilt with only their listed fields.
 */
export function parseSync(body: unknown): SyncBody | null {
  if (!isPlainObject(body)) return null;
  const { catalog, snapshot } = body;
  if (!isCatalog(catalog) || !isSnapshot(snapshot, catalog)) return null;
  // The requirement list and the repos' checks come together, or not at all.
  const { requirements } = catalog;
  if (requirements === undefined) {
    if (snapshot.repos !== undefined) return null;
  } else if (
    !isRequirements(requirements) ||
    !isRepos(snapshot.repos, requirements)
  ) {
    return null;
  }
  const onboardResults = parseOnboardResults(body.onboardResults, requirements);
  if (!onboardResults) return null;
  const answerResults = parseAnswerResults(body.answerResults);
  if (!answerResults) return null;
  const artifacts = parseArtifacts(body.artifacts);
  if (!artifacts) return null;
  const events = parseEvents(body.events, new Set(artifacts.map((a) => a.id)));
  if (!events) return null;
  return {
    catalog,
    snapshot,
    events,
    artifacts,
    onboardResults,
    answerResults,
  };
}
