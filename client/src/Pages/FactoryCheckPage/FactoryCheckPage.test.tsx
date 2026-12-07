import { act, fireEvent, screen, within } from "@testing-library/react";
import axios from "axios";
import { saveSession } from "../../utils/session";
import { renderApp } from "../../test/renderApp";
import { makeToken } from "../../test/tokens";
import { httpError, networkError } from "../../test/axios";
import type {
  RepoCheck,
  RepoCheckResponse,
} from "../../Services/FactoryService";
import {
  MIN,
  SEC,
  SERVER_NOW,
  ago,
  fail,
  pass,
  requirements,
} from "../../test/factoryReposFixtures";

vi.mock("@react-oauth/google", () => import("../../test/googleOAuthMock"));
vi.mock("axios", async (importOriginal) => {
  const actual = await importOriginal<typeof import("axios")>();
  return {
    ...actual,
    default: { ...actual.default, get: vi.fn(), post: vi.fn() },
  };
});

const get = vi.mocked(axios.get);
const post = vi.mocked(axios.post);

const ID = "0b6c8a52-3d1e-4f7a-9c2b-5e8d1f4a7b90";
const NEW_ID = "7f1e2d3c-4b5a-4968-8776-655443322110";
const REPO = "playola-radio/quick-interview-editor";

function check(overrides: Partial<RepoCheck> = {}): RepoCheck {
  return {
    id: ID,
    repo: REPO,
    greptileInstalled: false,
    sentAt: ago(20 * SEC),
    outcome: "checking",
    result: null,
    ...overrides,
  };
}

const notAdded = () =>
  check({
    outcome: "not_added",
    sentAt: ago(4 * MIN),
    result: {
      base: "main",
      baseSha: "7d41c0e9a1",
      checkedAt: ago(2 * MIN),
      checks: [
        pass("marge_watson_push"),
        fail("greptile", REPO),
        pass("agent_instructions"),
        fail("qa_section", REPO),
        fail("demo_environment", REPO),
        pass("design_canvas"),
      ],
      fixPrompt: `You are working in ${REPO}.\nAdd a QA section.`,
    },
  });

const added = () =>
  check({
    outcome: "added",
    greptileInstalled: true,
    sentAt: ago(1 * MIN),
    result: {
      base: "main",
      baseSha: "2be8f10c33",
      checkedAt: ago(10 * SEC),
      checks: requirements().map((r) => pass(r.id)),
      fixPrompt: null,
    },
  });

const cannotOpen = () =>
  check({
    repo: "playola-radio/quick-interview-edtor",
    outcome: "cannot_open",
    sentAt: ago(1 * MIN),
  });

const noAnswer = (overrides: Partial<RepoCheck> = {}) =>
  check({ outcome: "no_answer", sentAt: ago(20 * MIN), ...overrides });

function response(
  c: RepoCheck,
  overrides: Partial<RepoCheckResponse> = {},
): RepoCheckResponse {
  return {
    check: c,
    requirements: requirements(),
    receivedAt: ago(12 * SEC),
    serverNow: SERVER_NOW,
    ...overrides,
  };
}

/** Answers each check's address with its response. */
function answer(byId: Record<string, RepoCheckResponse>) {
  get.mockImplementation(async (url: string) => {
    const id = decodeURIComponent(url.slice(url.lastIndexOf("/") + 1));
    const found = byId[id];
    if (!found) throw httpError(404, { error: "not_found" });
    return { data: found };
  });
}

async function renderCheck(data: RepoCheckResponse, id = ID) {
  answer({ [id]: data });
  const view = renderApp(`/factory/repos/checks/${id}`);
  await act(async () => {});
  return view;
}

const sendAgain = () => screen.getByRole("button", { name: /Send again/ });
const summary = () => document.querySelector(".check-summary") as HTMLElement;

beforeEach(() => {
  localStorage.clear();
  get.mockReset();
  post.mockReset();
  saveSession(makeToken({ email: "brian@playola.fm" }));
});

describe("each outcome", () => {
  test("checking: the sent age and every requirement not checked yet", async () => {
    await renderCheck(response(check()));
    expect(
      screen.getByRole("heading", { level: 1, name: "quick-interview-editor" }),
    );
    expect(screen.getByText("Checking…", { selector: ".check-chip" }));
    expect(screen.getByText(`Checking ${REPO}…`));
    expect(
      screen.getByText(
        "Sent 20 s ago. The factory machine picks it up on its next report, usually within a minute. This page updates by itself.",
      ),
    );
    expect(screen.getByText("Checking 6 requirements"));
    expect(
      document.querySelectorAll(".requirement-item--notChecked .cell-mark"),
    ).toHaveLength(6);
    expect(document.querySelector(".repo__meta")).toBeNull();
    expect(screen.getByRole("link", { name: /Open on GitHub/ }));
  });

  test("not added: the meta line, the summary with Check again, then the checks, steps and prompt", async () => {
    await renderCheck(response(notAdded()));
    expect(screen.getByText("Not added", { selector: ".check-chip" }));
    expect(document.querySelector(".repo__meta")?.textContent).toBe(
      `${REPO} · base main · checked 2 min ago at 7d41c0e`,
    );
    expect(
      within(summary()).getByText("Not added: missing 3 of 6 requirements"),
    );
    expect(
      within(summary()).getByText(
        "Nothing changed on the factory machine. Fix what's below, then check again.",
      ),
    );
    expect(
      within(summary()).getByRole("link", { name: /Check again/ }),
    ).toHaveAttribute("href", `/factory/repos/add?repo=${REPO}`);
    expect(screen.getByText("Missing · 3 of 6"));
    expect(screen.getByText("Met · 3 of 6"));
    expect(
      screen.getByText(
        "Do this on GitHub or Greptile yourself. The prompt can't.",
      ),
    );
    expect(screen.getByText("Install Greptile on this repo"));
    expect(screen.getByText(/You are working in/));
    expect(screen.getByRole("link", { name: /Open on GitHub/ }));
  });

  test("added: the meta line, Open repo, Back to Repos and the met list", async () => {
    await renderCheck(response(added()));
    expect(screen.getByText("Added", { selector: ".check-chip" }));
    expect(document.querySelector(".repo__meta")?.textContent).toBe(
      `${REPO} · base main · checked 10 s ago at 2be8f10`,
    );
    expect(
      within(summary()).getByText(
        "Added. The factory now builds in this repo.",
      ),
    );
    expect(
      within(summary()).getByText(
        "It meets all 6 requirements on main. It shows in Repos from now on.",
      ),
    );
    expect(
      within(summary()).getByRole("link", { name: /Open repo/ }),
    ).toHaveAttribute("href", `/factory/repos/${REPO}`);
    expect(
      within(summary()).getByRole("link", { name: "Back to Repos" }),
    ).toHaveAttribute("href", "/factory/repos");
    expect(screen.getByText("Met · 6 of 6"));
    expect(screen.queryByText(/Missing ·/)).toBeNull();
    expect(screen.getByRole("link", { name: /Open on GitHub/ }));
  });

  test("couldn't open: the message with Fix the address, and no Open on GitHub", async () => {
    await renderCheck(response(cannotOpen()));
    expect(screen.getByText("Not added", { selector: ".check-chip" }));
    expect(
      within(summary()).getByText(
        "The factory couldn't open playola-radio/quick-interview-edtor",
      ),
    );
    expect(
      within(summary()).getByText(
        "GitHub says there's no such repo, or marge-watson can't see it. Check the address. If the repo is private, give marge-watson access first.",
      ),
    );
    expect(
      within(summary()).getByRole("link", { name: /Fix the address/ }),
    ).toHaveAttribute(
      "href",
      "/factory/repos/add?repo=playola-radio/quick-interview-edtor",
    );
    expect(screen.queryByRole("link", { name: /GitHub/ })).toBeNull();
    expect(document.querySelector(".repo__meta")).toBeNull();
  });

  test("no answer: the message with Send again", async () => {
    await renderCheck(response(noAnswer()));
    expect(screen.getByText("Not added", { selector: ".check-chip" }));
    expect(within(summary()).getByText("No answer from the factory machine"));
    expect(
      within(summary()).getByText(
        "It didn't report within 15 minutes of you sending this, so the check stopped. Nothing has been added yet; this page updates if it answers later.",
      ),
    );
    expect(sendAgain()).not.toBeDisabled();
    expect(screen.getByRole("link", { name: /Open on GitHub/ }));
    expect(document.querySelector(".repo__meta")).toBeNull();
  });

  test("added counts what it met, even after a requirement is added", async () => {
    const extra = {
      id: "new_rule",
      title: "New rule",
      description: "Added after the check.",
      scope: "repo" as const,
    };
    await renderCheck(
      response(added(), { requirements: [...requirements(), extra] }),
    );
    expect(
      within(summary()).getByText(
        "It meets all 6 requirements on main. It shows in Repos from now on.",
      ),
    );
  });

  test("not added counts like the list under it after a requirement is removed", async () => {
    await renderCheck(
      response(notAdded(), {
        requirements: requirements().filter((r) => r.id !== "qa_section"),
      }),
    );
    expect(
      within(summary()).getByText("Not added: missing 2 of 5 requirements"),
    );
    expect(screen.getByText("Missing · 2 of 5"));
  });

  test("requirements missing from the answer read as an empty list", async () => {
    await renderCheck(response(check(), { requirements: null }));
    expect(screen.getByText("Checking 0 requirements"));
  });

  test("the crumbs end at Check · <short name>, and a phone goes back to Repos", async () => {
    await renderCheck(response(check()));
    const nav = screen.getByRole("navigation");
    expect(within(nav).getByText("Check · quick-interview-editor"));
    expect(
      within(nav)
        .getAllByRole("link", { name: "Repos" })
        .map((link) => link.getAttribute("href")),
    ).toEqual(["/factory/repos", "/factory/repos"]);
  });
});

describe("the banner", () => {
  test("a waiting check shows the banner and the Still waiting line when out of date", async () => {
    await renderCheck(
      response(check({ sentAt: ago(6 * MIN) }), { receivedAt: ago(14 * MIN) }),
    );
    expect(screen.getByText("The factory machine hasn't reported for 14 min."));
    expect(
      screen.getByText(
        "This check waits for its next report. If none comes within 15 min of sending, the check stops and nothing is added.",
      ),
    );
    expect(
      screen.getByText(
        "Sent 6 min ago. Still waiting for the factory machine to pick it up.",
      ),
    );
  });

  test("a waiting check shows no banner while the report is fresh", async () => {
    await renderCheck(response(check()));
    expect(screen.queryByText(/hasn't reported for/)).toBeNull();
    expect(screen.queryByText(/Still waiting/)).toBeNull();
  });

  test.each([
    ["not_added", notAdded],
    ["added", added],
    ["cannot_open", cannotOpen],
    ["no_answer", noAnswer],
  ])("an answered check (%s) never shows the banner", async (_, make) => {
    await renderCheck(response(make(), { receivedAt: ago(3 * 60 * MIN) }));
    expect(screen.queryByText(/hasn't reported for/)).toBeNull();
  });
});

describe("Send again", () => {
  test("is disabled while sending, posts the same repo and checkbox and shows the new check", async () => {
    answer({
      [ID]: response(noAnswer({ greptileInstalled: true })),
      [NEW_ID]: response(
        check({ id: NEW_ID, greptileInstalled: true, sentAt: SERVER_NOW }),
      ),
    });
    renderApp(`/factory/repos/checks/${ID}`);
    await act(async () => {});
    let resolve!: (value: unknown) => void;
    post.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    await act(async () => {
      fireEvent.click(sendAgain());
    });
    expect(post).toHaveBeenCalledWith(
      expect.stringMatching(/\/v1\/factory\/repo-checks$/),
      { address: REPO, greptileInstalled: true },
      expect.anything(),
    );
    expect(screen.getByRole("button", { name: /Sending…/ })).toBeDisabled();
    await act(async () => {
      resolve({
        status: 201,
        data: response(check({ id: NEW_ID, sentAt: SERVER_NOW })),
      });
    });
    await act(async () => {});
    expect(window.location.pathname).toBe(`/factory/repos/checks/${NEW_ID}`);
    expect(screen.getByText(`Checking ${REPO}…`));
    expect(screen.queryByText("No answer from the factory machine")).toBeNull();
  });

  test("a failure shows Couldn't send. Try again.", async () => {
    await renderCheck(response(noAnswer()));
    post.mockRejectedValue(networkError());
    await act(async () => {
      fireEvent.click(sendAgain());
    });
    expect(screen.getByText("Couldn't send. Try again."));
    expect(sendAgain()).not.toBeDisabled();
  });

  test("a 409 already_watched opens the repo's page", async () => {
    await renderCheck(response(noAnswer()));
    post.mockRejectedValue(httpError(409, { error: "already_watched" }));
    get.mockResolvedValue({ data: { requirements: null } });
    await act(async () => {
      fireEvent.click(sendAgain());
    });
    expect(window.location.pathname).toBe(`/factory/repos/${REPO}`);
  });

  test("a 401 clears the session and goes to sign-in for this check", async () => {
    await renderCheck(response(noAnswer()));
    post.mockRejectedValue(httpError(401, { error: "unauthorized" }));
    await act(async () => {
      fireEvent.click(sendAgain());
    });
    expect(localStorage.length).toBe(0);
    expect(window.location.search).toBe(
      "?redirectTo=" + encodeURIComponent(`/factory/repos/checks/${ID}`),
    );
  });

  test("an answer after leaving the page is ignored", async () => {
    const view = await renderCheck(response(noAnswer()));
    let resolve!: (value: unknown) => void;
    post.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    await act(async () => {
      fireEvent.click(sendAgain());
    });
    view.unmount();
    await act(async () => {
      resolve({ status: 201, data: response(check({ id: NEW_ID })) });
    });
    expect(window.location.pathname).toBe(`/factory/repos/checks/${ID}`);
  });

  test("an answer after moving to another check is ignored, and that check starts fresh", async () => {
    const OTHER = "11111111-2222-4333-8444-555555555555";
    answer({
      [ID]: response(noAnswer()),
      [OTHER]: response(
        noAnswer({ id: OTHER, repo: "playola-radio/other-repo" }),
      ),
    });
    renderApp(`/factory/repos/checks/${ID}`);
    await act(async () => {});
    let resolve!: (value: unknown) => void;
    post.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    await act(async () => {
      fireEvent.click(sendAgain());
    });
    await act(async () => {
      window.history.pushState({}, "", `/factory/repos/checks/${OTHER}`);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await act(async () => {});
    expect(screen.getByRole("heading", { level: 1, name: "other-repo" }));
    expect(sendAgain()).not.toBeDisabled();
    await act(async () => {
      resolve({ status: 201, data: response(check({ id: NEW_ID })) });
    });
    expect(window.location.pathname).toBe(`/factory/repos/checks/${OTHER}`);
  });
});

describe("loading and polling", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([
    ["checking", check],
    ["no_answer", noAnswer],
  ])(
    "polls every 5 s while %s, so a late answer replaces it",
    async (_, make) => {
      vi.useFakeTimers();
      await renderCheck(response(make()));
      expect(get).toHaveBeenCalledTimes(1);
      answer({ [ID]: response(notAdded()) });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(get).toHaveBeenCalledTimes(2);
      expect(
        within(summary()).getByText("Not added: missing 3 of 6 requirements"),
      );
    },
  );

  test.each([
    ["added", added],
    ["not_added", notAdded],
    ["cannot_open", cannotOpen],
  ])("stops polling on %s", async (_, make) => {
    vi.useFakeTimers();
    await renderCheck(response(make()));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(get).toHaveBeenCalledTimes(1);
  });

  test("a 404 says the check is gone, with a link to add a repo", async () => {
    answer({});
    renderApp(`/factory/repos/checks/${ID}`);
    await act(async () => {});
    expect(screen.getByText("This check is gone"));
    expect(
      screen.getByText(
        "Checks are kept for 7 days. Add the repo again to check it now.",
      ),
    );
    expect(screen.getByRole("link", { name: /Add a repo/ })).toHaveAttribute(
      "href",
      "/factory/repos/add",
    );
    expect(screen.getByText("Check · …"));
  });

  test("loading shows Check · … and a placeholder", async () => {
    get.mockReturnValue(new Promise(() => {}));
    renderApp(`/factory/repos/checks/${ID}`);
    await act(async () => {});
    expect(screen.getByText("Check · …"));
    expect(screen.getByRole("status", { name: /Loading/ }));
  });

  test("couldn't load, and Try again loads it", async () => {
    get.mockRejectedValueOnce(networkError());
    renderApp(`/factory/repos/checks/${ID}`);
    await act(async () => {});
    expect(screen.getByText("Couldn't load this check"));
    answer({ [ID]: response(check()) });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    });
    expect(screen.getByText(`Checking ${REPO}…`));
  });

  test("a 401 returns to sign-in and back to this check", async () => {
    get.mockRejectedValue(httpError(401, { error: "unauthorized" }));
    renderApp(`/factory/repos/checks/${ID}`);
    await act(async () => {});
    expect(localStorage.length).toBe(0);
    expect(window.location.search).toBe(
      "?redirectTo=" + encodeURIComponent(`/factory/repos/checks/${ID}`),
    );
  });
});
