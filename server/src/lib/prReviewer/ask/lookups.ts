import {
  GitError,
  GitOutputTooLargeError,
  type CacheLease,
  type Git,
} from "../gitCache.js";
import { RESULT_MAX_CHARS } from "../llm/toolLoop.js";

/**
 * Read-only lookups for answering a question (design 004, ported from the
 * chapters app's RepoLookups). They read git objects only — `ls-tree`,
 * `cat-file`, `grep` — at the run's pinned head and base SHAs, in the PR's
 * git-cache directory. Lazy fetch is off there (GIT_NO_LAZY_FETCH), so a blob
 * missing from the partial clone is fetched explicitly by OID, authenticated,
 * under the lease's lock and size cap. Paths are relative to the repo root.
 */

export const READ_MAX_LINES = 400;
export const SEARCH_MAX_MATCHES = 100;
export const LIST_MAX_ENTRIES = 300;
/** Longer lines (minified files) are clipped. */
export const LINE_MAX_CHARS = 500;
/** A search over the whole head is refused above this many files. */
export const UNSCOPED_SEARCH_MAX_FILES = 10_000;
/** In a PR-only or large repo, the most files one search's path may cover. */
export const SCOPED_SEARCH_MAX_FILES = 3_000;
/** The most any one lookup command may print. */
export const LOOKUP_MAX_BYTES = 4 * 1024 * 1024;
export const LOCAL_TIMEOUT_MS = 15_000;
export const FETCH_TIMEOUT_MS = 30_000;

/** A lookup the model asked for that can't be done: its message goes back to the model. */
export class LookupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LookupError";
  }
}

export type Ref = "head" | "base";
export type ReadResult = {
  text: string;
  path: string;
  start: number;
  end: number;
};

type Entry = { type: string; oid: string; path: string };

export interface RepoLookupsOptions {
  git: Git;
  headSha: string;
  baseSha: string;
  /** Pins the PR's cache directory; called once, on the first lookup. */
  checkout: () => Promise<CacheLease>;
  /** A current installation token, for blob fetches. */
  auth: () => Promise<string>;
  signal?: AbortSignal;
}

export const unfetchable = (sha: string) =>
  `Commit \`${sha.slice(0, 7)}\` can no longer be fetched from GitHub; answer from the diff and chapters.`;

export const clip = (s: string, max: number) =>
  s.length > max ? `${s.slice(0, max)}…` : s;

/** Control characters (a newline included) become spaces. */
export const printable = (s: string) =>
  [...s].map((c) => (c < " " || c === "\u007f" ? " " : c)).join("");

/** Repo-relative: no leading, trailing or repeated /, no "." segments; "." is the root. ".." is refused. */
export function cleanPath(path: string): string {
  if (path.includes("\0")) throw new LookupError("the path has a NUL byte");
  const segments = path
    .trim()
    .split("/")
    .filter((s) => s !== "" && s !== ".");
  const p = segments.join("/");
  if (segments.includes(".."))
    throw new LookupError(
      `${p} leaves the repo; paths are relative to its root`,
    );
  return p;
}

/**
 * One answer's lookups. The lease is taken on first use and held until
 * `release()`. If the checkout or a blob fetch fails (a force-pushed commit),
 * every later lookup fails with the same "can no longer be fetched" message,
 * so the model answers from what it has; the thread itself never fails.
 */
export class RepoLookups {
  private lease: Promise<CacheLease> | null = null;
  private gone: string | null = null;
  private shape: Promise<{ partial: boolean; prOnly: boolean }> | null = null;
  private headCount: Promise<number> | null = null;
  constructor(private readonly opts: RepoLookupsOptions) {}

  /** Unpins the cache directory, if a lookup pinned it. */
  async release(): Promise<void> {
    const lease = this.lease;
    this.lease = null;
    if (!lease) return;
    try {
      (await lease).release();
    } catch {
      // the checkout failed: nothing is pinned
    }
  }

  async readFile(
    path: string,
    ref: Ref = "head",
    start = 1,
    end?: number,
  ): Promise<ReadResult> {
    const p = cleanPath(path);
    if (!p) throw new LookupError("the repo root is a folder; use list_dir");
    const entry = await this.entry(ref, p);
    if (!entry) throw new LookupError(`there is no ${p} at ${ref}`);
    if (entry.type === "tree")
      throw new LookupError(`${p} is a folder; use list_dir`);
    if (entry.type === "commit")
      throw new LookupError(
        `${p} is a submodule; its files aren't in this repo`,
      );
    await this.hydrate([entry.oid], this.sha(ref));
    const size = Number(
      (await this.local(["cat-file", "-s", entry.oid])).trim(),
    );
    if (size > LOOKUP_MAX_BYTES)
      throw new LookupError(
        `${p} at ${ref} is too big to read; use search to find the lines you need`,
      );
    const content = await this.local(["cat-file", "blob", entry.oid]);
    if (content.includes("\0")) throw new LookupError(`${p} is a binary file`);
    const lines = content.split("\n");
    if (content.endsWith("\n")) lines.pop();
    const total = content === "" ? 0 : lines.length;
    if (total === 0)
      return { text: `${p} at ${ref} is empty.`, path: p, start: 0, end: 0 };
    const first = Number.isFinite(start) ? Math.max(1, Math.floor(start)) : 1;
    if (first > total)
      throw new LookupError(`${p} at ${ref} has ${total} lines`);
    const cap = first + READ_MAX_LINES - 1;
    const last = Math.min(
      total,
      cap,
      end !== undefined && Number.isFinite(end)
        ? Math.max(first, Math.floor(end))
        : cap,
    );
    // Stop at a line boundary before the tool loop's character cut, so the
    // recorded range and the "read on" hint match what the model was sent.
    const width = String(last).length;
    const budget = RESULT_MAX_CHARS - p.length - 200;
    const body: string[] = [];
    let used = 0;
    for (let n = first; n <= last; n++) {
      const line = `${String(n).padStart(width)}  ${clip(lines[n - 1], LINE_MAX_CHARS)}`;
      if (body.length > 0 && used + line.length + 1 > budget) break;
      body.push(line);
      used += line.length + 1;
    }
    const sent = first + body.length - 1;
    const more =
      sent < total
        ? [`(${total - sent} more lines; read on with start=${sent + 1})`]
        : [];
    return {
      text: [
        `${p} at ${ref}, lines ${first}–${sent} of ${total}:`,
        ...body,
        ...more,
      ].join("\n"),
      path: p,
      start: first,
      end: sent,
    };
  }

  async listDir(path: string): Promise<{ text: string; path: string }> {
    const p = cleanPath(path);
    if (p) {
      const entry = await this.entry("head", p);
      if (!entry) throw new LookupError(`there is no ${p} at head`);
      if (entry.type === "blob")
        throw new LookupError(`${p} is a file; use read_file`);
      if (entry.type === "commit")
        throw new LookupError(
          `${p} is a submodule; its files aren't in this repo`,
        );
    }
    const entries = await this.lsTree(
      this.sha("head"),
      p ? ["--", `:(literal)${p}/`] : [],
    );
    const names = entries.map((e) => {
      const name = p ? e.path.slice(p.length + 1) : e.path;
      return e.type === "tree"
        ? `${name}/`
        : e.type === "commit"
          ? `${name} (submodule)`
          : name;
    });
    const where = p ? `${p}/ at head` : "The repo root at head";
    const more =
      names.length > LIST_MAX_ENTRIES
        ? [`(${names.length - LIST_MAX_ENTRIES} more not shown)`]
        : [];
    return {
      text: [
        `${where}, ${names.length} entries:`,
        ...names.slice(0, LIST_MAX_ENTRIES),
        ...more,
      ].join("\n"),
      path: p,
    };
  }

  /** `git grep` at head: an extended regex per line, case-sensitive, binaries skipped. */
  async search(
    pattern: string,
    path?: string,
  ): Promise<{ text: string; path?: string }> {
    if (pattern.includes("\0"))
      throw new LookupError("the pattern has a NUL byte");
    if (!pattern.trim()) throw new LookupError("the pattern is empty");
    const p = path === undefined ? "" : cleanPath(path);
    await this.fetchForSearch(p);
    const where = p ? ` in ${p}` : "";
    const scope = p ? { path: p } : {};
    let out: string;
    try {
      out = await this.local([
        "grep",
        "-n",
        "-I",
        "-E",
        "-e",
        pattern,
        this.sha("head"),
        ...(p ? ["--", `:(literal)${p}`] : []),
      ]);
    } catch (err) {
      if (err instanceof GitOutputTooLargeError)
        throw new LookupError(
          `too many matches for \`${pattern}\`${where}; narrow the pattern or the path`,
        );
      if (err instanceof GitError && err.exitCode === 1)
        return {
          text: `No matches for \`${pattern}\`${where} at head.`,
          ...scope,
        };
      if (err instanceof GitError && err.exitCode === 128) {
        const reason = err.stderr
          .trim()
          .split("\n")[0]
          .replace(/^fatal: /, "");
        throw new LookupError(`git grep refused it: ${reason}`);
      }
      throw err;
    }
    const prefix = `${this.opts.headSha}:`;
    const matches = out
      .split("\n")
      .filter(Boolean)
      .map((l) =>
        clip(l.startsWith(prefix) ? l.slice(prefix.length) : l, LINE_MAX_CHARS),
      );
    const n = matches.length;
    const head = `${n} match${n === 1 ? "" : "es"} for \`${pattern}\`${where} at head (path:line:text):`;
    const more =
      n > SEARCH_MAX_MATCHES
        ? [
            `(${n - SEARCH_MAX_MATCHES} more not shown; narrow the pattern or the path)`,
          ]
        : [];
    return {
      text: [head, ...matches.slice(0, SEARCH_MAX_MATCHES), ...more].join("\n"),
      ...scope,
    };
  }

  /**
   * Hydrates the blobs a search reads, in one batch. A PR-only clone, or a
   * head with more than 10,000 files, needs a path covering at most 3,000.
   */
  private async fetchForSearch(p: string): Promise<void> {
    const { prOnly } = await this.readShape();
    const nameAFolder = new LookupError(
      `this repository is too large to search all at once: name a folder to search, one with at most ${SCOPED_SEARCH_MAX_FILES} files`,
    );
    if (!p && prOnly) throw nameAFolder;
    let blobs: Entry[];
    try {
      blobs = (
        await this.lsTree(this.sha("head"), [
          "-r",
          ...(p ? ["--", `:(literal)${p}`] : []),
        ])
      ).filter((e) => e.type === "blob");
    } catch (err) {
      if (err instanceof GitOutputTooLargeError) throw nameAFolder;
      throw err;
    }
    if (!p && blobs.length > UNSCOPED_SEARCH_MAX_FILES) throw nameAFolder;
    if (p && blobs.length > SCOPED_SEARCH_MAX_FILES) {
      if (prOnly || (await this.headFileCount()) > UNSCOPED_SEARCH_MAX_FILES)
        throw new LookupError(
          `${p} has ${blobs.length} files; search a folder with at most ${SCOPED_SEARCH_MAX_FILES}`,
        );
    }
    await this.hydrate([...new Set(blobs.map((b) => b.oid))], this.sha("head"));
  }

  private headFileCount(): Promise<number> {
    this.headCount ??= this.lsTree(this.sha("head"), ["-r"]).then(
      (entries) => entries.filter((e) => e.type === "blob").length,
      (err: unknown) => {
        if (err instanceof GitOutputTooLargeError) return Infinity;
        this.headCount = null;
        throw err;
      },
    );
    return this.headCount;
  }

  /** Fetches the blobs (by OID) the partial clone lacks, in one authenticated batch. */
  private async hydrate(oids: string[], sha: string): Promise<void> {
    if (oids.length === 0) return;
    const { partial } = await this.readShape();
    if (!partial) return;
    const lease = await this.acquire();
    await lease.withLock(async () => {
      const missing = await this.missing(oids);
      if (missing.length === 0) return;
      try {
        await lease.withSizeCap((signal) =>
          this.opts.git.run(
            [
              "-c",
              "fetch.negotiationAlgorithm=noop",
              "fetch",
              "--quiet",
              "--no-tags",
              "--no-write-fetch-head",
              "--no-auto-gc",
              "--recurse-submodules=no",
              "--filter=blob:none",
              "--stdin",
              "origin",
            ],
            {
              cwd: lease.dir,
              auth: this.opts.auth,
              input: missing.join("\n") + "\n",
              signal: this.opts.signal
                ? AbortSignal.any([signal, this.opts.signal])
                : signal,
              timeoutMs: FETCH_TIMEOUT_MS,
            },
          ),
        );
      } catch (err) {
        if (this.opts.signal?.aborted) throw err;
        this.gone = unfetchable(sha);
        throw new LookupError(this.gone);
      }
    }, this.opts.signal);
  }

  private async missing(oids: string[]): Promise<string[]> {
    const check = await this.local(
      ["cat-file", "--batch-check"],
      oids.join("\n") + "\n",
    );
    return check
      .split("\n")
      .filter((l) => l.endsWith(" missing"))
      .map((l) => l.split(" ")[0]);
  }

  private readShape(): Promise<{ partial: boolean; prOnly: boolean }> {
    this.shape ??= (async () => {
      let partial = false;
      try {
        partial =
          (
            await this.local(["config", "--get", "remote.origin.promisor"])
          ).trim() === "true";
      } catch {
        partial = false;
      }
      const shallow = (
        await this.local(["rev-parse", "--is-shallow-repository"])
      ).trim();
      return { partial, prOnly: shallow === "true" };
    })();
    this.shape.catch(() => (this.shape = null));
    return this.shape;
  }

  private acquire(): Promise<CacheLease> {
    if (this.gone) return Promise.reject(new LookupError(this.gone));
    if (!this.lease) {
      const lease = this.opts.checkout();
      lease.catch(() => {
        if (!this.opts.signal?.aborted)
          this.gone = unfetchable(this.opts.headSha);
      });
      this.lease = lease;
    }
    return this.lease.catch((err: unknown) => {
      if (this.gone) throw new LookupError(this.gone);
      throw err;
    });
  }

  private sha(ref: Ref): string {
    return ref === "base" ? this.opts.baseSha : this.opts.headSha;
  }

  /** The tree entry at `p`, from the tree alone: nothing is fetched to answer it. */
  private async entry(ref: Ref, p: string): Promise<Entry | null> {
    return (
      (await this.lsTree(this.sha(ref), ["--", `:(literal)${p}`])).find(
        (e) => e.path === p,
      ) ?? null
    );
  }

  private async lsTree(sha: string, args: string[]): Promise<Entry[]> {
    const out = await this.local(["ls-tree", "-z", sha, ...args]);
    return out
      .split("\0")
      .filter(Boolean)
      .map((line) => {
        const tab = line.indexOf("\t");
        const [, type, oid] = line.slice(0, tab).split(" ");
        return { type, oid, path: line.slice(tab + 1) };
      });
  }

  /** A local (no network) git command in the lease's directory. */
  private async local(args: string[], input?: string): Promise<string> {
    const lease = await this.acquire();
    return this.opts.git.run(args, {
      cwd: lease.dir,
      input,
      signal: this.opts.signal,
      timeoutMs: LOCAL_TIMEOUT_MS,
      maxBytes: LOOKUP_MAX_BYTES,
    });
  }
}
