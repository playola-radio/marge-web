import { assert } from "chai";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";
import { Sequelize } from "sequelize";
import { FakeGitHub } from "./fakeGitHub.js";
import { startPrReviewer } from "./index.js";
import { refuseLiveThreads } from "./ask/askRunner.test.js";
import { refuseLiveRuns } from "./runner.test.js";

const serverDir = fileURLToPath(new URL("../../..", import.meta.url));

async function freePort(): Promise<number> {
  const srv = createServer().listen(0);
  await once(srv, "listening");
  const { port } = srv.address() as { port: number };
  srv.close();
  return port;
}

describe("PR reviewer startup", () => {
  it("stays off, logging one line, without a database or credentials", () => {
    const logs: string[] = [];
    const reviewer = startPrReviewer({}, { log: (m) => logs.push(m) });
    assert.isNull(reviewer);
    assert.deepEqual(logs, [
      "pr_reviewer_off missing DATABASE_URL, ANTHROPIC_API_KEY (or workload identity), GITHUB_APP_ID/GITHUB_APP_PRIVATE_KEY",
    ]);
  });

  it("stays off when only some of the reviewer's settings are present", () => {
    const logs: string[] = [];
    const sequelize = new Sequelize("postgres://unused@127.0.0.1:1/none", {
      dialect: "postgres",
      logging: false,
    });
    const reviewer = startPrReviewer(
      { ANTHROPIC_API_KEY: "sk-test" },
      { log: (m) => logs.push(m), sequelize },
    );
    assert.isNull(reviewer);
    assert.deepEqual(logs, [
      "pr_reviewer_off missing GITHUB_APP_ID/GITHUB_APP_PRIVATE_KEY",
    ]);
  });

  it("counts workload identity federation env as LLM credentials", () => {
    const logs: string[] = [];
    const sequelize = new Sequelize("postgres://unused@127.0.0.1:1/none", {
      dialect: "postgres",
      logging: false,
    });
    const reviewer = startPrReviewer(
      {
        ANTHROPIC_FEDERATION_RULE_ID: "fdrl_test",
        ANTHROPIC_ORGANIZATION_ID: "org-test",
        ANTHROPIC_IDENTITY_TOKEN_FILE: "/var/lib/render/oidc/anthropic.jwt",
      },
      { log: (m) => logs.push(m), sequelize },
    );
    assert.isNull(reviewer);
    assert.deepEqual(logs, [
      "pr_reviewer_off missing GITHUB_APP_ID/GITHUB_APP_PRIVATE_KEY",
    ]);
  });

  it("counts the fake GitHub and fake LLM as available, so only a database is missing", () => {
    const logs: string[] = [];
    const reviewer = startPrReviewer(
      { PR_REVIEWER_GITHUB: "fake", PR_REVIEWER_LLM: "fake" },
      { log: (m) => logs.push(m), sequelize: null },
    );
    assert.isNull(reviewer);
    assert.deepEqual(logs, ["pr_reviewer_off missing DATABASE_URL"]);
  });

  it("boots the server with KV_BACKEND=memory, no DATABASE_URL and no reviewer credentials, runner off", async function () {
    this.timeout(20_000);
    const port = await freePort();
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const key of [
      "DATABASE_URL",
      "ANTHROPIC_API_KEY",
      "ANTHROPIC_FEDERATION_RULE_ID",
      "ANTHROPIC_ORGANIZATION_ID",
      "ANTHROPIC_IDENTITY_TOKEN_FILE",
      "ANTHROPIC_IDENTITY_TOKEN",
      "PR_REVIEWER_LLM",
      "GITHUB_APP_ID",
      "GITHUB_APP_PRIVATE_KEY",
    ])
      delete env[key];
    Object.assign(env, {
      BASE_URL: `http://localhost:${port}`,
      KV_BACKEND: "memory",
      PORT: String(port),
      JWT_SECRET: "startup-secret",
    });
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "src/server.ts"],
      {
        cwd: serverDir,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    try {
      for (let i = 0; i < 150 && !out.includes("listening on"); i += 1)
        await new Promise((r) => setTimeout(r, 100));
      assert.include(out, `marge-web listening on :${port}`);
      assert.include(out, "pr_reviewer_off missing DATABASE_URL");
      assert.notInclude(out, "startup_failed");
      const res = await fetch(`http://localhost:${port}/healthz`);
      assert.equal(res.status, 200);
      const token = jwt.sign({ email: "a@playola.fm" }, "startup-secret", {
        algorithm: "HS256",
      });
      const reviewer = await fetch(
        `http://localhost:${port}/v1/pr-reviewer/runs/0d4f8a1e-6c2b-4b4e-9a1a-2f6f1f1f9b3c`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      assert.equal(reviewer.status, 503);
      assert.deepEqual(await reviewer.json(), {
        error: "pr_reviewer_unavailable",
      });
    } finally {
      child.kill();
      await once(child, "exit");
    }
  });

  const dbUrl = process.env.DATABASE_URL;
  (dbUrl ? it : it.skip)(
    "starts the runner with a database and both fakes, with no secrets",
    async () => {
      const sequelize = new Sequelize(dbUrl as string, {
        dialect: "postgres",
        logging: false,
      });
      const logs: string[] = [];
      let reviewer: ReturnType<typeof startPrReviewer> | undefined;
      try {
        await refuseLiveRuns(sequelize);
        await refuseLiveThreads(sequelize);
        reviewer = startPrReviewer(
          { PR_REVIEWER_GITHUB: "fake", PR_REVIEWER_LLM: "fake" },
          { log: (m) => logs.push(m), sequelize },
        );
        assert.instanceOf(reviewer?.github, FakeGitHub);
        assert.include(logs, "pr_reviewer_on model=fake");
      } finally {
        await reviewer?.runner.stop();
        await reviewer?.askRunner.stop();
        await sequelize.close();
      }
    },
  );
});
