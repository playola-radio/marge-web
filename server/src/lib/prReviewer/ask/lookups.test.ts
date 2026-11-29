import { assert } from "chai";
import {
  Git,
  GitCache,
  PR_ONLY_ABOVE_KB,
  spawnGit,
  type GitSpawn,
  type PrSource,
} from "../gitCache.js";
import {
  FixtureRepo,
  lines,
  removeDir,
  tempDir,
} from "../repoFixtures.test.js";
import {
  LookupError,
  READ_MAX_LINES,
  RepoLookups,
  SEARCH_MAX_MATCHES,
} from "./lookups.js";
import { RESULT_MAX_CHARS } from "../llm/toolLoop.js";
import { runLookup } from "./tools.js";

function recordingGit(): { git: Git; calls: string[][] } {
  const calls: string[][] = [];
  const spawn: GitSpawn = (argv, opts) => {
    calls.push(argv);
    return spawnGit(argv, opts);
  };
  return { git: new Git(spawn), calls };
}

const isNetwork = (argv: string[]) =>
  argv.includes("fetch") || argv.includes("clone");

const numbered = (n: number, word = "line") =>
  Array.from({ length: n }, (_, i) => `${word} ${i + 1}`);

/** An upstream whose PR grows src/long.ts and adds src/new.ts and src/wide.ts. */
function upstream() {
  const up = FixtureRepo.create();
  up.commit("base", {
    "README.md": lines("# Widgets"),
    "src/long.ts": lines(...numbered(10)),
    "src/empty.ts": "",
  });
  const base = up.head();
  up.checkout("feature", true);
  const head = up.commit("grow", {
    "src/long.ts": lines(...numbered(500)),
    "src/new.ts": lines(...numbered(150, "match")),
    "src/wide.ts": lines(...numbered(400, "w".repeat(100))),
  });
  up.checkout("main");
  return { up, base, head };
}

describe("RepoLookups", function () {
  this.timeout(20_000);
  let root: string;
  let up: FixtureRepo;
  let base: string;
  let head: string;

  beforeEach(() => {
    root = tempDir("lookups");
    ({ up, base, head } = upstream());
  });
  afterEach(() => {
    removeDir(root);
    up.remove();
  });

  const source = (overrides: Partial<PrSource> = {}): PrSource => ({
    org: "acme",
    repo: "widgets",
    prNumber: 7,
    headSha: head,
    baseSha: base,
    remoteUrl: up.url,
    token: async () => "tok-lookup",
    repoSizeKb: async () => 100,
    prCommits: async () => up.prCommits(base, head),
    ...overrides,
  });

  function lookups(git: Git, src: PrSource = source()) {
    const cache = new GitCache({ root, git });
    return new RepoLookups({
      git,
      headSha: src.headSha,
      baseSha: src.baseSha,
      checkout: () => cache.checkout(src, { timeoutMs: 30_000 }),
      auth: src.token,
    });
  }

  it("reads numbered lines at head and at base, at most 400 per read, and refuses ../ paths", async () => {
    const repo = lookups(new Git());
    try {
      const atHead = await repo.readFile("src/long.ts");
      assert.equal(atHead.start, 1);
      assert.equal(atHead.end, READ_MAX_LINES);
      assert.include(atHead.text, "src/long.ts at head, lines 1–400 of 500:");
      assert.include(atHead.text, "400  line 400");
      assert.notInclude(atHead.text, "line 401");
      assert.include(atHead.text, "(100 more lines; read on with start=401)");

      const range = await repo.readFile("./src/long.ts", "head", 10, 12);
      assert.deepEqual(
        [range.path, range.start, range.end],
        ["src/long.ts", 10, 12],
      );

      const atBase = await repo.readFile("src/long.ts", "base");
      assert.include(atBase.text, "src/long.ts at base, lines 1–10 of 10:");

      const empty = await repo.readFile("src/empty.ts");
      assert.deepEqual([empty.start, empty.end], [0, 0]);

      for (const bad of ["../etc/passwd", "src/../../x"]) {
        const err = await repo.readFile(bad).then(
          () => null,
          (e: unknown) => e,
        );
        assert.instanceOf(err, LookupError, bad);
      }
      const missing = await repo.readFile("src/new.ts", "base").then(
        () => null,
        (e: unknown) => e as Error,
      );
      assert.instanceOf(missing, LookupError);
      assert.include(missing!.message, "there is no src/new.ts at base");
    } finally {
      await repo.release();
    }
  });

  it("stops a read of long lines at a line boundary within the tool result limit", async () => {
    const repo = lookups(new Git());
    try {
      const { result, ran } = await runLookup(repo, {
        kind: "read",
        path: "src/wide.ts",
        ref: "head",
      });
      assert.isAtMost(result.content.length, RESULT_MAX_CHARS);
      assert.isDefined(ran);
      const end = ran!.kind === "read" ? ran!.end : 0;
      assert.isAbove(end, 100);
      assert.isBelow(end, 400);
      const shown = result.content.split("\n");
      assert.match(shown.at(-2)!, new RegExp(`^\\s*${end}  w`));
      assert.include(result.content, `lines 1–${end} of 400:`);
      assert.equal(
        shown.at(-1),
        `(${400 - end} more lines; read on with start=${end + 1})`,
      );
    } finally {
      await repo.release();
    }
  });

  it("fetches a blob missing from the partial clone once, by OID, with the auth header, and nothing else", async () => {
    const { git, calls } = recordingGit();
    const repo = lookups(git);
    try {
      await repo.listDir(""); // the checkout (a blobless clone) happens here
      const before = calls.length;
      await repo.readFile("README.md");
      await repo.readFile("README.md");
      const network = calls.slice(before).filter(isNetwork);
      assert.lengthOf(network, 1);
      assert.include(network[0], "--stdin");
      assert.isTrue(
        network[0].some((a) =>
          a.startsWith("http.extraHeader=Authorization: Basic "),
        ),
      );
    } finally {
      await repo.release();
    }
  });

  it("returns at most 100 search matches, says when there are none, and reports a bad pattern", async () => {
    const repo = lookups(new Git());
    try {
      const all = await repo.search("^match [0-9]+$");
      const shown = all.text
        .split("\n")
        .filter((l) => l.startsWith("src/new.ts:"));
      assert.lengthOf(shown, SEARCH_MAX_MATCHES);
      assert.include(all.text, "150 matches");
      assert.include(all.text, "(50 more not shown");

      const scoped = await repo.search("line 7$", "src");
      assert.equal(scoped.path, "src");
      assert.include(scoped.text, "src/long.ts:7:line 7");

      const none = await repo.search("no such words");
      assert.include(none.text, "No matches");

      const bad = await repo.search("(").then(
        () => null,
        (e: unknown) => e as Error,
      );
      assert.instanceOf(bad, LookupError);
      assert.include(bad!.message, "git grep refused it");
    } finally {
      await repo.release();
    }
  });

  it("requires a path to search a PR-only clone", async () => {
    const src = source({ repoSizeKb: async () => PR_ONLY_ABOVE_KB + 1 });
    const repo = lookups(new Git(), src);
    try {
      const err = await repo.search("match").then(
        () => null,
        (e: unknown) => e as Error,
      );
      assert.instanceOf(err, LookupError);
      assert.include(err!.message, "name a folder");
      const scoped = await repo.search("^match 1$", "src");
      assert.include(scoped.text, "src/new.ts:1:match 1");
    } finally {
      await repo.release();
    }
  });

  it("lists the repo root at head", async () => {
    const repo = lookups(new Git());
    try {
      const root = await repo.listDir("");
      assert.equal(root.path, "");
      assert.include(root.text, "The repo root at head, 2 entries:");
      assert.include(root.text, "README.md");
      assert.include(root.text, "src/");
      const src = await repo.listDir("src");
      assert.include(src.text, "new.ts");
    } finally {
      await repo.release();
    }
  });

  it("after a failed checkout, every lookup in that answer is an error naming the commit", async () => {
    const git = new Git();
    let checkouts = 0;
    const repo = new RepoLookups({
      git,
      headSha: head,
      baseSha: base,
      checkout: async () => {
        checkouts++;
        throw new Error("fatal: remote error: upload-pack: not our ref");
      },
      auth: async () => "t",
    });
    const first = await runLookup(repo, { kind: "list", path: "" });
    const second = await runLookup(repo, {
      kind: "read",
      path: "README.md",
      ref: "base",
    });
    for (const r of [first, second]) {
      assert.isTrue(r.result.isError);
      assert.include(r.result.content, `Commit \`${head.slice(0, 7)}\``);
      assert.include(r.result.content, "can no longer be fetched from GitHub");
      assert.isUndefined(r.ran);
    }
    assert.equal(checkouts, 1);
    await repo.release();
  });
});
