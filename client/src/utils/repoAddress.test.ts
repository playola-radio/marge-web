import { parseRepoAddress } from "./repoAddress";

// The same cases as the server's (server/src/lib/repoChecks/repoChecks.lib.test.ts), so the two stay in step.
describe("parseRepoAddress", () => {
  for (const address of [
    "owner/name",
    "github.com/owner/name",
    "https://www.github.com/owner/name/",
    "https://github.com/owner/name.git",
    "https://github.com/owner/name.git/",
    "https://github.com/owner/name/tree/main",
    "https://github.com/owner/name?tab=readme",
    "http://GitHub.com/owner/name#readme",
    "owner/name.git/",
    "owner/name/",
    "  owner/name  ",
  ]) {
    test(`reads "${address}" as owner/name`, () => {
      expect(parseRepoAddress(address)).toBe("owner/name");
    });
  }

  test("keeps the case and the characters GitHub allows", () => {
    expect(parseRepoAddress("Playola-Radio/quick_interview.editor")).toBe(
      "Playola-Radio/quick_interview.editor",
    );
  });

  for (const address of [
    "name",
    "owner/",
    "owner/name/extra",
    "gitlab.com/owner/name",
    "https://gitlab.com/owner",
    "https://owner/name",
    "www.gitlab.com/owner/name",
    "www.github.com/owner",
    "./name",
    "owner/..",
    "owner/na me",
    `owner/${"n".repeat(101)}`,
    "",
    "   ",
  ]) {
    test(`refuses "${address}"`, () => {
      expect(parseRepoAddress(address)).toBeNull();
    });
  }
});
