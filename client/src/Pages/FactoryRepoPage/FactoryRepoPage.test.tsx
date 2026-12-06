import { act, fireEvent, screen, within } from "@testing-library/react";
import axios from "axios";
import { saveSession } from "../../utils/session";
import { renderApp } from "../../test/renderApp";
import { makeToken } from "../../test/tokens";
import { httpError, networkError } from "../../test/axios";
import type { ReposResponse } from "../../Services/FactoryService";
import {
  MIN,
  SEC,
  ago,
  notConnected,
  reposResponse,
  watched,
} from "../../test/factoryReposFixtures";

vi.mock("@react-oauth/google", () => import("../../test/googleOAuthMock"));
vi.mock("axios", async (importOriginal) => {
  const actual = await importOriginal<typeof import("axios")>();
  return { ...actual, default: { ...actual.default, get: vi.fn() } };
});

const get = vi.mocked(axios.get);
const writeText = vi.fn();

beforeAll(() => {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
});

beforeEach(() => {
  localStorage.clear();
  get.mockReset();
  writeText.mockReset();
  writeText.mockResolvedValue(undefined);
  saveSession(makeToken({ email: "brian@playola.fm" }));
});

afterEach(() => {
  vi.useRealTimers();
});

const IOS = "/factory/repos/playola-radio/playola-radio-ios";
const ANDROID = "/factory/repos/playola-radio/playola-radio-android";

async function renderLoaded(path = IOS, data: ReposResponse = reposResponse()) {
  get.mockResolvedValue({ data });
  const view = renderApp(path);
  await act(async () => {});
  return view;
}

const meta = (container: HTMLElement) =>
  container.querySelector(".repo__meta")?.textContent;
const section = (container: HTMLElement, kind: string) =>
  container.querySelector<HTMLElement>(`.repo-checks__section--${kind}`);
const titlesIn = (el: HTMLElement | null) =>
  Array.from(
    el?.querySelectorAll(".requirement-item__title") ?? [],
    (t) => t.textContent,
  );
const stepsPanel = () =>
  screen.queryByRole("region", { name: "Steps for you" });
const promptPanel = () => screen.queryByRole("region", { name: "Fix prompt" });
const copyButton = () =>
  within(promptPanel()!).getByRole("button", {
    name: /Copy prompt|Copied|Couldn't copy/,
  });

describe("loaded", () => {
  test("the title, its chip, Open on GitHub and the meta line", async () => {
    const { container } = await renderLoaded();
    expect(
      screen.getByRole("heading", { level: 1, name: "playola-radio-ios" }),
    ).toBeInTheDocument();
    expect(
      container.querySelector(".repo__title .end-label"),
    ).toHaveTextContent("2 missing");
    expect(
      screen.getByRole("link", { name: /Open on GitHub/ }),
    ).toHaveAttribute(
      "href",
      "https://github.com/playola-radio/playola-radio-ios",
    );
    expect(meta(container)).toBe(
      "playola-radio/playola-radio-ios · base develop · checked 3 min ago at 9c03e7b · Updated 12 s ago",
    );
  });

  test("the meta line without a base commit, and before any check", async () => {
    const data = reposResponse({
      repos: [
        watched("playola", [], { baseSha: null }),
        watched("marge-web", [], { baseSha: null, checkedAt: null }, []),
      ],
    });
    const first = await renderLoaded(
      "/factory/repos/playola-radio/playola",
      data,
    );
    expect(meta(first.container)).toBe(
      "playola-radio/playola · base develop · checked 3 min ago · Updated 12 s ago",
    );
    first.unmount();
    const second = await renderLoaded(
      "/factory/repos/playola-radio/marge-web",
      data,
    );
    expect(meta(second.container)).toBe(
      "playola-radio/marge-web · base develop · not checked yet · Updated 12 s ago",
    );
  });

  test("missing comes before met, each with kind and description, the reason only on missing", async () => {
    const { container } = await renderLoaded();
    const missing = section(container, "missing")!;
    const met = section(container, "met")!;
    expect(missing.compareDocumentPosition(met)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(within(missing).getByRole("heading")).toHaveTextContent(
      "Missing · 2 of 6",
    );
    expect(within(met).getByRole("heading")).toHaveTextContent("Met · 4 of 6");
    expect(titlesIn(missing)).toEqual(["Push access", "QA section"]);
    expect(titlesIn(met)).toEqual([
      "Greptile",
      "Agent instructions",
      "Demo env",
      "Design canvas",
    ]);
    expect(missing).toHaveTextContent("GitHub · you fix");
    expect(missing).toHaveTextContent("In repo · prompt fixes");
    expect(missing).toHaveTextContent(
      "marge-watson can push branches and open pull requests.",
    );
    expect(missing).toHaveTextContent(
      "marge-watson can read this repo but can't push to it.",
    );
    expect(met.querySelector(".requirement-item__reason")).toBeNull();
    expect(section(container, "notChecked")).toBeNull();
  });

  test("a requirement with no check sits under Not checked yet", async () => {
    const { container } = await renderLoaded(
      "/factory/repos/playola-radio/factory",
    );
    expect(titlesIn(section(container, "notChecked"))).toEqual([
      "Design canvas",
    ]);
  });

  test("a GitHub requirement gives a numbered step with its link and stays out of the prompt", async () => {
    await renderLoaded();
    const steps = stepsPanel()!;
    expect(steps).toHaveTextContent(
      "Do this on GitHub yourself. The prompt can't.",
    );
    expect(within(steps).getByText("1")).toBeInTheDocument();
    expect(steps).toHaveTextContent("Give marge-watson write access");
    const link = within(steps).getByRole("link", {
      name: "Open collaborator settings",
    });
    expect(link).toHaveAttribute(
      "href",
      "https://github.com/playola-radio/playola-radio-ios/settings/access",
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(promptPanel()).toHaveTextContent(
      "It opens one pull request against develop that adds the 1 missing item.",
    );
    expect(promptPanel()).not.toHaveTextContent("Give marge-watson");
  });

  test("the prompt note counts 3 missing items and there are no steps", async () => {
    await renderLoaded(ANDROID);
    expect(promptPanel()).toHaveTextContent("adds the 3 missing items.");
    expect(stepsPanel()).toBeNull();
  });

  test("with only GitHub items missing there is no prompt panel", async () => {
    await renderLoaded(
      "/factory/repos/playola-radio/playola",
      reposResponse({
        repos: [watched("playola", ["marge_watson_push", "greptile"])],
      }),
    );
    expect(promptPanel()).toBeNull();
    expect(
      within(stepsPanel()!)
        .getAllByRole("listitem")
        .map((li) => li.textContent?.[0]),
    ).toEqual(["1", "2"]);
  });

  test("all met has no right column", async () => {
    const { container } = await renderLoaded(
      "/factory/repos/playola-radio/playola",
    );
    expect(container.querySelector(".repo-checks__side")).toBeNull();
    expect(section(container, "missing")).toBeNull();
    expect(
      within(section(container, "met")!).getByRole("heading"),
    ).toHaveTextContent("Met · 6 of 6");
    expect(
      container.querySelector(".repo__title .end-label"),
    ).toHaveTextContent("All met");
  });

  test("the rerun note sits under Copy prompt", async () => {
    await renderLoaded();
    const note = within(promptPanel()!).getByText(
      "Checks rerun within 15 min of the pull request merging into develop.",
    );
    expect(copyButton().compareDocumentPosition(note)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  test("the address matches the repo in another case", async () => {
    await renderLoaded("/factory/repos/Playola-Radio/PLAYOLA-RADIO-IOS");
    expect(
      screen.getByRole("heading", { level: 1, name: "playola-radio-ios" }),
    ).toBeInTheDocument();
  });
});

describe("Copy prompt", () => {
  test("writes the whole prompt and reads Copied, then Copy prompt after 3 s", async () => {
    vi.useFakeTimers();
    await renderLoaded(ANDROID);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(copyButton());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const prompt = reposResponse().repos![2].fixPrompt;
    expect(writeText).toHaveBeenCalledWith(prompt);
    expect(copyButton()).toHaveTextContent("Copied");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_999);
    });
    expect(copyButton()).toHaveTextContent("Copied");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(copyButton()).toHaveTextContent("Copy prompt");
  });

  test("a second click restarts the 3 s", async () => {
    vi.useFakeTimers();
    await renderLoaded(ANDROID);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(copyButton());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    fireEvent.click(copyButton());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(copyButton()).toHaveTextContent("Copied");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(copyButton()).toHaveTextContent("Copy prompt");
  });

  test("reads Couldn't copy when the clipboard refuses", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    await renderLoaded(ANDROID);
    fireEvent.click(copyButton());
    await act(async () => {});
    expect(copyButton()).toHaveTextContent("Couldn't copy");
  });

  test("Show the whole prompt removes the preview cap and itself", async () => {
    const { container } = await renderLoaded(ANDROID);
    expect(
      container.querySelector(".fix-prompt__block--preview"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Show the whole prompt" }),
    );
    expect(container.querySelector(".fix-prompt__block--preview")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Show the whole prompt" }),
    ).toBeNull();
    expect(container.querySelector(".fix-prompt__block")).toHaveTextContent(
      "Line 30 of the prompt.",
    );
  });
});

describe("states", () => {
  test("an unknown repo reads Not a factory repo with a way back", async () => {
    await renderLoaded("/factory/repos/playola-radio/old-station-app");
    expect(screen.getByText("Not a factory repo")).toBeInTheDocument();
    expect(
      screen.getByText(
        "playola-radio/old-station-app isn't on the factory's list. It may have been removed on the factory machine.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Repos" })).toHaveAttribute(
      "href",
      "/factory/repos",
    );
  });

  test("loading shows the name and Open on GitHub from the address", () => {
    get.mockReturnValue(new Promise(() => {}));
    renderApp(IOS);
    expect(
      screen.getByRole("heading", { level: 1, name: "playola-radio-ios" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Open on GitHub/ }),
    ).toHaveAttribute(
      "href",
      "https://github.com/playola-radio/playola-radio-ios",
    );
    expect(screen.getByLabelText("Loading this repo")).toBeInTheDocument();
  });

  test("couldn't load, then Try again loads", async () => {
    get.mockRejectedValueOnce(networkError());
    renderApp(IOS);
    expect(
      await screen.findByText("Couldn't load this repo"),
    ).toBeInTheDocument();
    get.mockResolvedValue({ data: reposResponse() });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Missing · 2 of 6")).toBeInTheDocument();
  });

  test("not connected", async () => {
    await renderLoaded(IOS, notConnected());
    expect(screen.getByText("Not connected yet")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("the banner, with the detail wording, when the report is over 3 minutes old", async () => {
    await renderLoaded(
      IOS,
      reposResponse({ receivedAt: ago(14 * MIN + 5 * SEC) }),
    );
    const banner = screen.getByRole("status");
    expect(banner).toHaveTextContent(
      "The factory machine hasn't reported for 14 min.",
    );
    expect(banner).toHaveTextContent("These checks are from its last report.");
    expect(banner).not.toHaveTextContent("A repo you add");
  });

  test("a 401 returns to this page's address after sign-in", async () => {
    get.mockRejectedValue(httpError(401, { error: "unauthorized" }));
    renderApp(IOS);
    await screen.findByRole("button", { name: /sign in with google/i });
    expect(window.location.search).toBe(
      `?redirectTo=${encodeURIComponent(IOS)}`,
    );
  });
});
