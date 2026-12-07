import { act, fireEvent, screen, within } from "@testing-library/react";
import axios from "axios";
import { saveSession } from "../../utils/session";
import { renderApp } from "../../test/renderApp";
import { makeToken } from "../../test/tokens";
import { httpError, networkError } from "../../test/axios";
import type {
  RepoCheck,
  RepoCheckResponse,
  ReposResponse,
} from "../../Services/FactoryService";
import {
  MIN,
  SERVER_NOW,
  ago,
  notConnected,
  requirements,
  reposResponse,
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

const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const waiting = (overrides: Partial<RepoCheck> = {}): RepoCheck => ({
  id: "0b6c8a52-3d1e-4f7a-9c2b-5e8d1f4a7b90",
  repo: "playola-radio/quick-interview-editor",
  greptileInstalled: false,
  sentAt: SERVER_NOW,
  outcome: "checking",
  result: null,
  ...overrides,
});

const checkResponse = (check: RepoCheck): RepoCheckResponse => ({
  check,
  requirements: requirements(),
  receivedAt: ago(12_000),
  serverNow: SERVER_NOW,
});

/** Answers GETs: the repos list for the form, and a check for its page. */
function answerGets(repos: ReposResponse = reposResponse()) {
  get.mockImplementation(async (url: string) => {
    if (url.includes("/repo-checks/")) {
      return { data: checkResponse(waiting()) };
    }
    return { data: repos };
  });
}

beforeEach(() => {
  localStorage.clear();
  get.mockReset();
  post.mockReset();
  saveSession(makeToken({ email: "brian@playola.fm" }));
});

async function renderForm(
  repos: ReposResponse = reposResponse(),
  path = "/factory/repos/add",
) {
  answerGets(repos);
  const view = renderApp(path);
  await act(async () => {});
  return view;
}

const field = () =>
  screen.getByRole("textbox", { name: "GitHub repo" }) as HTMLInputElement;
const checkbox = () =>
  screen.getByRole("checkbox", {
    name: /Greptile is installed on this repo/,
  }) as HTMLInputElement;
const checkButton = () => screen.getByRole("button", { name: /Check repo/ });
const type = (value: string) =>
  fireEvent.change(field(), { target: { value } });
async function submit() {
  await act(async () => {
    fireEvent.click(checkButton());
  });
}

describe("form", () => {
  test("crumbs, heading and the empty form", async () => {
    await renderForm();
    expect(screen.getByRole("heading", { name: "Add a repo" }));
    const nav = screen.getByRole("navigation");
    expect(within(nav).getByRole("link", { name: "Software Factory" }));
    // The desktop crumb and the phone's back link.
    expect(
      within(nav)
        .getAllByRole("link", { name: "Repos" })
        .map((link) => link.getAttribute("href")),
    ).toEqual(["/factory/repos", "/factory/repos"]);
    expect(within(nav).getByText("Add repo"));
    expect(field().value).toBe("");
    expect(checkbox().checked).toBe(false);
    expect(
      screen.getByText(
        "Paste the address from GitHub, or type owner/name. The factory uses develop if the repo has one, else its default branch.",
      ),
    );
    expect(
      screen.getByText("Nothing is added unless it meets every requirement."),
    );
  });

  test("?repo=owner/name fills the field", async () => {
    await renderForm(
      reposResponse(),
      "/factory/repos/add?repo=playola-radio/quick-interview-editor",
    );
    expect(field().value).toBe("playola-radio/quick-interview-editor");
  });

  test("a bad address shows its error in place of the hint and sends nothing", async () => {
    await renderForm();
    type("not a repo");
    await submit();
    expect(screen.getByText("Use github.com/owner/name or owner/name."));
    expect(screen.queryByText(/Paste the address from GitHub/)).toBeNull();
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(post).not.toHaveBeenCalled();
  });

  test("a watched repo, in another case, shows it is one with Open it and sends nothing", async () => {
    await renderForm();
    type("https://github.com/Playola-Radio/Marge-Web");
    await submit();
    expect(
      screen.getByText("Playola-Radio/Marge-Web is already a factory repo."),
    );
    expect(screen.getByRole("link", { name: "Open it" })).toHaveAttribute(
      "href",
      "/factory/repos/Playola-Radio/Marge-Web",
    );
    expect(post).not.toHaveBeenCalled();
  });

  test("an edit clears the inline error", async () => {
    await renderForm();
    type("nope");
    await submit();
    expect(screen.getByText("Use github.com/owner/name or owner/name."));
    type("nope/");
    expect(
      screen.queryByText("Use github.com/owner/name or owner/name."),
    ).toBeNull();
    expect(screen.getByText(/Paste the address from GitHub/));
  });

  test.each([201, 200])(
    "a good address sends the address and checkbox, shows Sending… and opens the check on %i",
    async (status) => {
      await renderForm();
      let answer!: (value: unknown) => void;
      post.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      type(" github.com/playola-radio/quick-interview-editor ");
      fireEvent.click(checkbox());
      await submit();
      expect(post).toHaveBeenCalledWith(
        expect.stringMatching(/\/v1\/factory\/repo-checks$/),
        {
          address: " github.com/playola-radio/quick-interview-editor ",
          greptileInstalled: true,
        },
        expect.anything(),
      );
      const sending = screen.getByRole("button", { name: /Sending…/ });
      expect(sending).toBeDisabled();
      await act(async () => {
        answer({ status, data: checkResponse(waiting()) });
      });
      expect(window.location.pathname).toBe(
        "/factory/repos/checks/0b6c8a52-3d1e-4f7a-9c2b-5e8d1f4a7b90",
      );
    },
  );

  test("a server 400 shows the bad address error", async () => {
    await renderForm();
    post.mockRejectedValue(httpError(400, { error: "invalid_address" }));
    type("playola-radio/quick-interview-editor");
    await submit();
    expect(screen.getByText("Use github.com/owner/name or owner/name."));
    expect(checkButton()).not.toBeDisabled();
  });

  test("a server 409 already_watched names the parsed owner/name", async () => {
    await renderForm();
    post.mockRejectedValue(httpError(409, { error: "already_watched" }));
    type("https://github.com/Owner/Name");
    await submit();
    expect(screen.getByText("Owner/Name is already a factory repo."));
    expect(screen.getByRole("link", { name: "Open it" })).toHaveAttribute(
      "href",
      "/factory/repos/Owner/Name",
    );
  });

  test("a 500 shows Couldn't send and keeps the input and checkbox", async () => {
    await renderForm();
    post.mockRejectedValue(httpError(500, { error: "internal" }));
    type("playola-radio/quick-interview-editor");
    fireEvent.click(checkbox());
    await submit();
    expect(screen.getByText("Couldn't send. Try again."));
    expect(field().value).toBe("playola-radio/quick-interview-editor");
    expect(checkbox().checked).toBe(true);
    expect(checkButton()).not.toBeDisabled();
  });

  test("an answer after leaving the page is ignored", async () => {
    const view = await renderForm();
    let answer!: (value: unknown) => void;
    post.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    type("playola-radio/quick-interview-editor");
    await submit();
    view.unmount();
    await act(async () => {
      answer({ status: 201, data: checkResponse(waiting()) });
    });
    expect(window.location.pathname).toBe("/factory/repos/add");
  });
});

describe("failures", () => {
  test("a failed background refresh then a good one keeps the typed address and checkbox", async () => {
    vi.useFakeTimers();
    try {
      await renderForm();
      type("playola-radio/quick-interview-editor");
      fireEvent.click(checkbox());
      get.mockRejectedValueOnce(networkError());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(screen.getByText("Couldn't load"));
      expect(screen.queryByRole("textbox")).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(field().value).toBe("playola-radio/quick-interview-editor");
      expect(checkbox().checked).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a 401 on sending clears the session and goes to sign-in to come back here", async () => {
    await renderForm(
      reposResponse(),
      "/factory/repos/add?repo=playola-radio/quick-interview-editor",
    );
    post.mockRejectedValue(httpError(401, { error: "unauthorized" }));
    await submit();
    expect(localStorage.length).toBe(0);
    expect(window.location.pathname).toBe("/");
    expect(window.location.search).toBe(
      "?redirectTo=" +
        encodeURIComponent(
          "/factory/repos/add?repo=playola-radio/quick-interview-editor",
        ),
    );
  });

  test("a 409 not_connected reloads, and the form shows again once connected", async () => {
    await renderForm();
    type("playola-radio/quick-interview-editor");
    post.mockRejectedValue(httpError(409, { error: "not_connected" }));
    get.mockResolvedValueOnce({ data: notConnected() });
    await submit();
    await act(async () => {});
    expect(screen.getByText("Not connected yet"));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  test("after not_connected, a reload that says connected shows the form", async () => {
    await renderForm(notConnected());
    expect(screen.getByText("Not connected yet"));
    expect(
      screen.getByText(
        "The factory machine hasn't sent its first report, so there's nothing to check a repo with yet.",
      ),
    );
    answerGets(reposResponse());
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {});
    expect(field());
  });
});

describe("lists and states", () => {
  const recent = () =>
    reposResponse({
      recentChecks: [
        {
          id: "c1",
          repo: "playola-radio/waiting-one",
          sentAt: ago(20_000),
          outcome: "checking",
          missing: 0,
        },
        {
          id: "c2",
          repo: "playola-radio/quick-interview-editor",
          sentAt: ago(2 * HOUR),
          outcome: "not_added",
          missing: 3,
        },
        {
          id: "c3",
          repo: "playola-radio/nowhere",
          sentAt: ago(5 * HOUR),
          outcome: "cannot_open",
          missing: 0,
        },
        {
          id: "c4",
          repo: "playola-radio/silent",
          sentAt: ago(26 * HOUR),
          outcome: "no_answer",
          missing: 0,
        },
        {
          id: "c5",
          repo: "playola-radio/marge-web",
          sentAt: ago(3 * DAY),
          outcome: "added",
          missing: 0,
        },
      ],
    });

  test("Check repo is disabled while the field is empty", async () => {
    await renderForm();
    expect(checkButton()).toBeDisabled();
    type("   ");
    expect(checkButton()).toBeDisabled();
    type("a/b");
    expect(checkButton()).not.toBeDisabled();
  });

  test("recent checks in the order sent, each with its label, link and age", async () => {
    await renderForm(recent());
    const section = screen.getByRole("region", { name: "Recent checks" });
    const links = within(section).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/factory/repos/checks/c1",
      "/factory/repos/checks/c2",
      "/factory/repos/checks/c3",
      "/factory/repos/checks/c4",
      "/factory/repos/checks/c5",
    ]);
    expect(links.map((link) => link.textContent)).toEqual([
      "waiting-oneChecking…20 s ago",
      "quick-interview-editorNot added · 3 missing2 h ago",
      "nowhereCouldn't open5 h ago",
      "silentNo answer1 day ago",
      "marge-webAdded3 days ago",
    ]);
    expect(within(section).getByText("Checks are kept for 7 days."));
  });

  test("no Recent checks section when there are none", async () => {
    await renderForm();
    expect(screen.queryByText("Recent checks")).toBeNull();
    expect(screen.queryByText("Checks are kept for 7 days.")).toBeNull();
  });

  test("the requirement list, without marks", async () => {
    await renderForm();
    const side = screen.getByRole("region", {
      name: "What the factory checks",
    });
    expect(
      within(side).getByText(
        "6 requirements. A repo needs all of them to be added.",
      ),
    );
    expect(
      within(side)
        .getAllByRole("listitem")
        .map((li) => li.querySelector(".requirement-item__title")?.textContent),
    ).toEqual(requirements().map((r) => r.title));
    expect(side.querySelector(".cell-mark")).toBeNull();
  });

  test("loading shows no form", async () => {
    get.mockReturnValue(new Promise(() => {}));
    renderApp("/factory/repos/add");
    await act(async () => {});
    expect(screen.getByRole("heading", { name: "Add a repo" }));
    expect(screen.getByRole("status", { name: /Loading/ }));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  test("couldn't load shows no form, and Try again loads it", async () => {
    get.mockRejectedValueOnce(networkError());
    renderApp("/factory/repos/add");
    await act(async () => {});
    expect(screen.getByText("Couldn't load"));
    expect(screen.queryByRole("textbox")).toBeNull();
    answerGets();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    });
    expect(field());
  });

  test("not connected shows no form and no requirement list", async () => {
    await renderForm(notConnected());
    expect(screen.getByText("Not connected yet"));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText("What the factory checks")).toBeNull();
  });

  test("a 401 returns to sign-in and back to the form", async () => {
    get.mockRejectedValue(httpError(401, { error: "unauthorized" }));
    renderApp("/factory/repos/add?repo=a/b");
    await act(async () => {});
    expect(localStorage.length).toBe(0);
    expect(window.location.search).toBe(
      "?redirectTo=" + encodeURIComponent("/factory/repos/add?repo=a/b"),
    );
  });
});
