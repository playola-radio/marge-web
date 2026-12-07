const GITHUB_PREFIX = /^(https?:\/\/)?(www\.)?github\.com\//i;
const REPO_PART = /^[A-Za-z0-9_.-]{1,100}$/;

function isRepoPart(value: string): boolean {
  return REPO_PART.test(value) && value !== "." && value !== "..";
}

/**
 * The repo a user typed, as `owner/name`, or `null` when it isn't one: the
 * server's rules exactly (server/src/lib/repoChecks), so the form catches a
 * bad address before sending. Takes a GitHub address (any further path, query
 * or fragment dropped) or a bare `owner/name`, each with an optional trailing
 * `/` or `.git`.
 */
export function parseRepoAddress(address: string): string | null {
  const trimmed = address.trim();
  let owner: string | undefined;
  let name: string | undefined;
  if (GITHUB_PREFIX.test(trimmed)) {
    const path = trimmed.replace(GITHUB_PREFIX, "").split(/[?#]/)[0];
    [owner, name] = path.split("/");
  } else {
    const parts = trimmed.replace(/\/$/, "").split("/");
    if (parts.length !== 2) return null;
    [owner, name] = parts;
  }
  name = name?.replace(/\.git$/, "");
  if (!owner || !name || !isRepoPart(owner) || !isRepoPart(name)) return null;
  return `${owner}/${name}`;
}
