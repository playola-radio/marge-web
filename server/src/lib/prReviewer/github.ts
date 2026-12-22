import jwt from "jsonwebtoken";

/**
 * Reads from GitHub as the marge-reviewer GitHub App: App JWT → installation
 * token (cached until shortly before its ~1 h expiry), then PR resolution over
 * the REST API. The same installation token also authenticates git fetches
 * (see gitCache.ts), which ask `installationToken` for a current token every time.
 */

export type GitHubErrorCode = "pr_not_found" | "github_error";

export type PullRequestState = "open" | "merged" | "closed";

export class GitHubError extends Error {
  constructor(
    readonly code: GitHubErrorCode,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "GitHubError";
  }
}

export interface PullRequestInfo {
  title: string;
  url: string;
  baseRef: string;
  headRef: string;
  /** The PR head commit, pinned for the run. */
  headSha: string;
  /** The merge base of the base branch and the head, pinned for the run. */
  baseSha: string;
  /** GitHub's commit count; never used to decide whether the diff is empty. */
  commits: number;
  /** Whether merge base → head changes any file. */
  hasNetDiff: boolean;
  state: PullRequestState;
  /** What a reader needs to decide whether the PR is worth generating chapters for. */
  author: string;
  body: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  /** GitHub lists at most 300; `changedFiles` is the true count. */
  files: ChangedFile[];
}

export interface ChangedFile {
  path: string;
  additions: number;
  deletions: number;
}

export interface PrCommit {
  sha: string;
  parents: string[];
}

/**
 * Everything the reviewer reads from GitHub. The real one is the GitHub App
 * below; the demo environment uses FakeGitHub (see githubSource.ts).
 */
export interface GitHubSource {
  /** A current token for git fetches from `remoteUrl`. */
  installationToken(org: string, repo: string): Promise<string>;
  resolvePullRequest(
    org: string,
    repo: string,
    prNumber: number,
  ): Promise<PullRequestInfo>;
  repoSizeKb(org: string, repo: string): Promise<number>;
  compareCommits(
    org: string,
    repo: string,
    baseSha: string,
    headSha: string,
  ): Promise<PrCommit[]>;
  /** The clone URL, with no credentials in it. */
  remoteUrl(org: string, repo: string): string;
}

export interface GitHubAppOptions {
  appId: string;
  /** PEM private key; literal "\n" sequences (as env vars often carry) are accepted. */
  privateKey: string;
  fetch?: typeof fetch;
  /** Milliseconds since the epoch; injectable for tests. */
  now?: () => number;
}

/** A token is re-minted once it is this close to expiring. */
const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;
const NAME = /^[A-Za-z0-9._-]+$/;

interface CachedToken {
  token: string;
  expiresAt: number;
}

function checkName(org: string, repo: string): void {
  if (!NAME.test(org) || !NAME.test(repo))
    throw new GitHubError(
      "pr_not_found",
      `Not a GitHub repository: ${org}/${repo}`,
    );
}

export class GitHubApp implements GitHubSource {
  private readonly appId: string;
  private readonly privateKey: string;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly installations = new Map<string, number>();
  private readonly tokens = new Map<number, CachedToken>();
  private readonly minting = new Map<number, Promise<CachedToken>>();

  constructor(options: GitHubAppOptions) {
    this.appId = options.appId;
    this.privateKey = options.privateKey.replace(/\\n/g, "\n");
    this.fetchFn = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
  }

  remoteUrl(org: string, repo: string): string {
    return `https://github.com/${org}/${repo}.git`;
  }

  /** A current installation token for the repo, minted or from cache. */
  async installationToken(org: string, repo: string): Promise<string> {
    checkName(org, repo);
    const installationId = await this.installationId(org, repo);
    const cached = this.tokens.get(installationId);
    if (cached && cached.expiresAt - TOKEN_REFRESH_MARGIN_MS > this.now())
      return cached.token;
    let pending = this.minting.get(installationId);
    if (!pending) {
      pending = this.mintToken(installationId).finally(() =>
        this.minting.delete(installationId),
      );
      this.minting.set(installationId, pending);
    }
    return (await pending).token;
  }

  async resolvePullRequest(
    org: string,
    repo: string,
    prNumber: number,
  ): Promise<PullRequestInfo> {
    checkName(org, repo);
    if (!Number.isSafeInteger(prNumber) || prNumber <= 0)
      throw new GitHubError(
        "pr_not_found",
        `Not a pull request number: ${prNumber}`,
      );
    const pr = (await this.repoGet(org, repo, `/pulls/${prNumber}`)) as {
      title: string;
      html_url: string;
      state: string;
      merged: boolean;
      body: string | null;
      user: { login: string } | null;
      commits: number;
      additions: number;
      deletions: number;
      changed_files: number;
      base: { ref: string; sha: string };
      head: { ref: string; sha: string };
    };
    const state: PullRequestState =
      pr.state === "open" ? "open" : pr.merged ? "merged" : "closed";
    // One compare call yields both the merge base and the net changed files.
    // An open PR compares against the base branch's current tip; a finished
    // one against the base GitHub froze when it closed, because once merged
    // the branch's tip already contains the head and the diff would be empty.
    // A branch whose commits cancel out has commits but no files, so the file
    // list — never the commit count — decides whether there is a diff.
    const base = state === "open" ? encodeRef(pr.base.ref) : pr.base.sha;
    const compare = (await this.repoGet(
      org,
      repo,
      `/compare/${base}...${pr.head.sha}?per_page=1`,
    )) as {
      merge_base_commit: { sha: string };
      files?: {
        filename: string;
        additions: number;
        deletions: number;
      }[];
    };
    const files = (compare.files ?? []).map((f) => ({
      path: f.filename,
      additions: f.additions,
      deletions: f.deletions,
    }));
    return {
      title: pr.title,
      url: pr.html_url,
      baseRef: pr.base.ref,
      headRef: pr.head.ref,
      headSha: pr.head.sha,
      baseSha: compare.merge_base_commit.sha,
      commits: pr.commits,
      hasNetDiff: files.length > 0,
      state,
      author: pr.user?.login ?? "",
      body: pr.body ?? "",
      additions: pr.additions,
      deletions: pr.deletions,
      changedFiles: pr.changed_files,
      files,
    };
  }

  /** GitHub's reported repository size, in KB. */
  async repoSizeKb(org: string, repo: string): Promise<number> {
    checkName(org, repo);
    const body = (await this.repoGet(org, repo, "")) as { size: number };
    return body.size;
  }

  /** Every commit in base...head with its parents, across compare pages. */
  async compareCommits(
    org: string,
    repo: string,
    baseSha: string,
    headSha: string,
  ): Promise<PrCommit[]> {
    checkName(org, repo);
    const commits: PrCommit[] = [];
    let total = Infinity;
    for (let page = 1; commits.length < total; page += 1) {
      const body = (await this.repoGet(
        org,
        repo,
        `/compare/${baseSha}...${headSha}?per_page=100&page=${page}`,
      )) as {
        total_commits: number;
        commits: { sha: string; parents: { sha: string }[] }[];
      };
      total = body.total_commits;
      if (body.commits.length === 0) break;
      for (const c of body.commits)
        commits.push({ sha: c.sha, parents: c.parents.map((p) => p.sha) });
    }
    if (commits.length !== total)
      throw new GitHubError(
        "github_error",
        `GitHub listed ${commits.length} of the pull request's ${total} commits`,
      );
    return commits;
  }

  private async installationId(org: string, repo: string): Promise<number> {
    const key = `${org}/${repo}`.toLowerCase();
    const known = this.installations.get(key);
    if (known !== undefined) return known;
    const body = (await this.request(
      "GET",
      `/repos/${org}/${repo}/installation`,
      `Bearer ${this.appJwt()}`,
    )) as { id: number };
    this.installations.set(key, body.id);
    return body.id;
  }

  private async mintToken(installationId: number): Promise<CachedToken> {
    const body = (await this.request(
      "POST",
      `/app/installations/${installationId}/access_tokens`,
      `Bearer ${this.appJwt()}`,
    )) as { token: string; expires_at: string };
    const token = { token: body.token, expiresAt: Date.parse(body.expires_at) };
    this.tokens.set(installationId, token);
    return token;
  }

  private appJwt(): string {
    const nowSec = Math.floor(this.now() / 1000);
    // Backdated a minute for clock drift; GitHub caps App JWTs at 10 minutes.
    return jwt.sign(
      { iat: nowSec - 60, exp: nowSec + 540, iss: this.appId },
      this.privateKey,
      { algorithm: "RS256" },
    );
  }

  private async repoGet(org: string, repo: string, path: string) {
    const token = await this.installationToken(org, repo);
    return this.request(
      "GET",
      `/repos/${org}/${repo}${path}`,
      `Bearer ${token}`,
    );
  }

  private async request(
    method: string,
    path: string,
    authorization: string,
  ): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetchFn(`https://api.github.com${path}`, {
        method,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: authorization,
          "User-Agent": "marge-pr-reviewer",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
      });
    } catch (err) {
      throw new GitHubError(
        "github_error",
        `Could not reach GitHub: ${(err as Error).message}`,
      );
    }
    if (res.status === 404)
      throw new GitHubError(
        "pr_not_found",
        `GitHub: not found (${method} ${path})`,
        404,
      );
    if (!res.ok)
      throw new GitHubError(
        "github_error",
        `GitHub answered HTTP ${res.status} to ${method} ${path}`,
        res.status,
      );
    return res.json();
  }
}

/** A stalled GitHub call fails after this long instead of hanging the run. */
const GITHUB_TIMEOUT_MS = 30_000;

/** A branch name for a URL path: each segment encoded, slashes kept. */
function encodeRef(ref: string): string {
  return ref.split("/").map(encodeURIComponent).join("/");
}
