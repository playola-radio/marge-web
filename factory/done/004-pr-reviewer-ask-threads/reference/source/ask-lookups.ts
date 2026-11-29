import { fetchMissingBlobs, NO_PROMPT, promisorRemote } from "../git/partial";
import { workRoot } from "../git/repo";
import { GitError, git } from "../git/run";
import { UserError } from "../util/errors";
import { clip } from "../util/text";

export const READ_MAX_LINES = 400;
export const SEARCH_MAX_MATCHES = 100;
export const LIST_MAX_ENTRIES = 300;
/** In a shallow partial clone (PR-only, spec §2.2), the most files one search may fetch. */
export const SCOPED_SEARCH_MAX_FILES = 3000;
/** Longer lines (minified files) are clipped. */
export const LINE_MAX_CHARS = 500;
/** The most one file read or one search may take from git; a model's request can't make us hold more. */
export const LOOKUP_MAX_BYTES = 16 * 1024 * 1024;

/** A lookup the model asked for that can't be done: the message goes back to it as the tool's error result. */
export class LookupError extends UserError {}

/** A promise made on first use and kept, unless it rejects: then the next call tries again. */
class Once<T> {
  private promise?: Promise<T>;
  get(make: () => Promise<T>): Promise<T> {
    const run = (this.promise ??= make());
    run.catch(() => {
      if (this.promise === run) this.promise = undefined;
    });
    return run;
  }
}

export type Ref = "head" | "base";
export type LookupRepo = { cwd: string; baseSha: string; headSha: string };
export type ReadResult = { text: string; path: string; start: number; end: number };
export type RawResult = { kind: "text"; text: string } | { kind: "binary" } | { kind: "too-big" };

type Entry = { mode: string; type: string; oid: string; path: string };

/**
 * Read-only lookups at a tour's two commits (Ask lookups spec §2). Only git objects are read: never the work
 * tree, the index or other branches. Paths are relative to the repo root.
 */
export class RepoLookups {
  private readonly root = new Once<string>();
  private readonly shape = new Once<{ promisor: string | null; shallow: boolean }>();
  /** The whole-tree blob fetch of a partial clone; a failed one is retried by the next search. */
  private readonly wholeTree = new Once<void>();
  private readonly maxSearchFiles: number;
  private readonly maxBytes: number;

  constructor(
    private readonly repo: LookupRepo,
    { maxSearchFiles = SCOPED_SEARCH_MAX_FILES, maxBytes = LOOKUP_MAX_BYTES }: { maxSearchFiles?: number; maxBytes?: number } = {},
  ) {
    this.maxSearchFiles = maxSearchFiles;
    this.maxBytes = maxBytes;
  }

  async readFile(path: string, ref: Ref = "head", start = 1, end?: number): Promise<ReadResult> {
    const p = cleanPath(path);
    if (!p) throw new LookupError("the repo root is a folder; use list_dir");
    const entry = await this.entry(ref, p);
    if (!entry) throw new LookupError(`there is no ${p} at ${ref}`);
    if (entry.type === "tree") throw new LookupError(`${p} is a folder; use list_dir`);
    if (entry.type === "commit") throw new LookupError(`${p} is a submodule; its files aren't in this repo`);
    let content: string;
    try {
      content = await git(await this.dir(), ["cat-file", "blob", entry.oid], { maxBuffer: this.maxBytes, env: NO_PROMPT });
    } catch (err) {
      if (err instanceof GitError && err.overflow) {
        throw new LookupError(`${p} at ${ref} is too big to read; use search to find the lines you need`);
      }
      throw err;
    }
    if (content.includes("\0")) throw new LookupError(`${p} is a binary file`);
    const lines = content.split("\n");
    if (content.endsWith("\n")) lines.pop();
    const total = content === "" ? 0 : lines.length;
    if (total === 0) return { text: `${p} at ${ref} is empty.`, path: p, start: 0, end: 0 };
    const first = Number.isFinite(start) ? Math.max(1, Math.floor(start)) : 1;
    if (first > total) throw new LookupError(`${p} at ${ref} has ${total} lines`);
    const cap = first + READ_MAX_LINES - 1;
    const last = Math.min(total, cap, end !== undefined && Number.isFinite(end) ? Math.max(first, Math.floor(end)) : cap);
    const width = String(last).length;
    const body = lines
      .slice(first - 1, last)
      .map((l, i) => `${String(first + i).padStart(width)}  ${clip(l, LINE_MAX_CHARS)}`);
    const more = last < total ? [`(${total - last} more lines; read on with start=${last + 1})`] : [];
    return { text: [`${p} at ${ref}, lines ${first}–${last} of ${total}:`, ...body, ...more].join("\n"), path: p, start: first, end: last };
  }

  /** The file's whole text at `ref`, for rendering (markdown spec §2): too big and binary are results, not errors. */
  async readRaw(path: string, { ref = "head", maxBytes = this.maxBytes }: { ref?: Ref; maxBytes?: number } = {}): Promise<RawResult> {
    const p = cleanPath(path);
    if (!p) throw new LookupError("the repo root isn't a file");
    const entry = await this.entry(ref, p);
    if (!entry) throw new LookupError(`there is no ${p} at ${ref}`);
    if (entry.type !== "blob") throw new LookupError(`${p} isn't a file`);
    let content: string;
    try {
      content = await git(await this.dir(), ["cat-file", "blob", entry.oid], { maxBuffer: maxBytes, env: NO_PROMPT });
    } catch (err) {
      if (err instanceof GitError && err.overflow) return { kind: "too-big" };
      throw err;
    }
    return content.includes("\0") ? { kind: "binary" } : { kind: "text", text: content };
  }

  async listDir(path: string): Promise<{ text: string; path: string }> {
    const p = cleanPath(path);
    if (p) {
      const entry = await this.entry("head", p);
      if (!entry) throw new LookupError(`there is no ${p} at head`);
      if (entry.type === "blob") throw new LookupError(`${p} is a file; use read_file`);
      if (entry.type === "commit") throw new LookupError(`${p} is a submodule; its files aren't in this repo`);
    }
    const entries = await this.lsTree(this.rev("head"), p ? ["--", `:(literal)${p}/`] : []);
    const names = entries.map((e) => {
      const name = p ? e.path.slice(p.length + 1) : e.path;
      return e.type === "tree" ? `${name}/` : e.type === "commit" ? `${name} (submodule)` : name;
    });
    const where = p ? `${p}/ at head` : "The repo root at head";
    const more = names.length > LIST_MAX_ENTRIES ? [`(${names.length - LIST_MAX_ENTRIES} more not shown)`] : [];
    return { text: [`${where}, ${names.length} entries:`, ...names.slice(0, LIST_MAX_ENTRIES), ...more].join("\n"), path: p };
  }

  /** `git grep` at head: an extended regex per line, binaries skipped. */
  async search(pattern: string, path?: string): Promise<{ text: string; path?: string }> {
    if (pattern.includes("\0")) throw new LookupError("the pattern has a NUL byte");
    if (!pattern.trim()) throw new LookupError("the pattern is empty");
    const p = path === undefined ? "" : cleanPath(path);
    await this.fetchForSearch(p);
    const where = p ? ` in ${p}` : "";
    const scope = p ? { path: p } : {};
    let out: string;
    try {
      // :(literal): a path is a path, not a glob.
      out = await git(await this.dir(), ["grep", "-n", "-I", "-E", "-e", pattern, this.rev("head"), ...(p ? ["--", `:(literal)${p}`] : [])], {
        maxBuffer: this.maxBytes,
        env: NO_PROMPT,
      });
    } catch (err) {
      if (err instanceof GitError && err.overflow) {
        throw new LookupError(`too many matches for \`${pattern}\`${where}; narrow the pattern or the path`);
      }
      if (err instanceof GitError && err.exitCode === 1) return { text: `No matches for \`${pattern}\`${where} at head.`, ...scope };
      if (err instanceof GitError && err.exitCode === 128) {
        const reason = err.stderr.trim().split("\n")[0].replace(/^fatal: /, "");
        throw new LookupError(`git grep refused it: ${reason}`);
      }
      throw err;
    }
    const prefix = `${this.repo.headSha}:`;
    const matches = out
      .split("\n")
      .filter(Boolean)
      .map((l) => clip(l.startsWith(prefix) ? l.slice(prefix.length) : l, LINE_MAX_CHARS));
    const n = matches.length;
    const head = `${n} match${n === 1 ? "" : "es"} for \`${pattern}\`${where} at head (path:line:text):`;
    const more = n > SEARCH_MAX_MATCHES ? [`(${n - SEARCH_MAX_MATCHES} more not shown; narrow the pattern or the path)`] : [];
    return { text: [head, ...matches.slice(0, SEARCH_MAX_MATCHES), ...more].join("\n"), ...scope };
  }

  /**
   * In a partial clone, git grep would fetch each missing blob it reads, one round trip each; fetch them in one
   * batch first (spec §2.1). A shallow one (PR-only) may be huge: only a named path's blobs, at most maxSearchFiles.
   */
  private async fetchForSearch(p: string): Promise<void> {
    const { promisor, shallow } = await this.shape.get(() => this.readShape());
    if (!promisor) return;
    if (!shallow) {
      return this.wholeTree.get(() => this.blobs("").then((oids) => this.fetchBlobs(promisor, oids)));
    }
    if (!p) {
      throw new LookupError(
        `this is a partial copy of a large repo: name a folder to search, one with at most ${this.maxSearchFiles} files`,
      );
    }
    const oids = await this.blobs(p);
    if (oids.length > this.maxSearchFiles) {
      throw new LookupError(`${p} has ${oids.length} files; search a folder with at most ${this.maxSearchFiles}`);
    }
    await this.fetchBlobs(promisor, oids);
  }

  private async readShape(): Promise<{ promisor: string | null; shallow: boolean }> {
    const dir = await this.dir();
    const [promisor, shallow] = await Promise.all([promisorRemote(dir), git(dir, ["rev-parse", "--is-shallow-repository"])]);
    return { promisor, shallow: shallow.trim() === "true" };
  }

  /** The blob ids under `p` ("" for all) at head. */
  private async blobs(p: string): Promise<string[]> {
    const entries = await this.lsTree(this.rev("head"), ["-r", ...(p ? ["--", `:(literal)${p}`] : [])]);
    return [...new Set(entries.filter((e) => e.type === "blob").map((e) => e.oid))];
  }

  private async fetchBlobs(remote: string, oids: string[]): Promise<void> {
    try {
      await fetchMissingBlobs(await this.dir(), remote, oids);
    } catch (err) {
      if (!(err instanceof GitError)) throw err;
      throw new LookupError(`couldn't fetch the files to search: ${err.stderr.trim().split("\n")[0] || err.message}`);
    }
  }

  /**
   * A commit to pass to git. Read from chapters.json, so checked: anything but an object id could be read as an option.
   */
  private rev(ref: Ref): string {
    const sha = ref === "base" ? this.repo.baseSha : this.repo.headSha;
    if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(sha)) throw new LookupError(`the tour's ${ref} commit isn't a commit id`);
    return sha;
  }

  /** Lookups run at the repo's root, so a path means the same in a subfolder cwd (local mode) as in a bare clone. */
  private dir(): Promise<string> {
    return this.root.get(() => workRoot(this.repo.cwd));
  }

  /** The tree entry at `p`, from the tree alone: a blobless clone fetches nothing to answer it. */
  private async entry(ref: Ref, p: string): Promise<Entry | null> {
    return (await this.lsTree(this.rev(ref), ["--", `:(literal)${p}`])).find((e) => e.path === p) ?? null;
  }

  private async lsTree(sha: string, args: string[]): Promise<Entry[]> {
    const out = await git(await this.dir(), ["ls-tree", "-z", sha, ...args], { env: NO_PROMPT });
    return out
      .split("\0")
      .filter(Boolean)
      .map((line) => {
        const tab = line.indexOf("\t");
        const [mode, type, oid] = line.slice(0, tab).split(" ");
        return { mode, type, oid, path: line.slice(tab + 1) };
      });
  }
}

/** Repo-relative: no leading, trailing or repeated /, no "." segments; "." is the root. A ".." segment is refused. */
export function cleanPath(path: string): string {
  if (path.includes("\0")) throw new LookupError("the path has a NUL byte");
  const segments = path.trim().split("/").filter((s) => s !== "" && s !== ".");
  const p = segments.join("/");
  if (segments.includes("..")) throw new LookupError(`${p} leaves the repo; paths are relative to its root`);
  return p;
}
