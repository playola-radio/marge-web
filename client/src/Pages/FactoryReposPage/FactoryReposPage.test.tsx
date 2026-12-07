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
  requirements,
  reposResponse,
  watched,
} from "../../test/factoryReposFixtures";

vi.mock("@react-oauth/google", () => import("../../test/googleOAuthMock"));
vi.mock("axios", async (importOriginal) => {
  const actual = await importOriginal<typeof import("axios")>();
  return { ...actual, default: { ...actual.default, get: vi.fn() } };
});

const get = vi.mocked(axios.get);

beforeEach(() => {
  localStorage.clear();
  get.mockReset();
  saveSession(makeToken({ email: "brian@playola.fm" }));
});

async function renderLoaded(data: ReposResponse = reposResponse()) {
  get.mockResolvedValue({ data });
  const view = renderApp("/factory/repos");
  await act(async () => {});
  return view;
}

const grid = () => screen.getByRole("table");
const gridRows = () => within(grid()).getAllByRole("row").slice(1);
const gridRowOf = (name: string) =>
  within(grid())
    .getByRole("link", { name })
    .closest("tr") as HTMLTableRowElement;
const cards = (container: HTMLElement) =>
  Array.from(container.querySelectorAll<HTMLElement>(".repo-card"));
const cardOf = (container: HTMLElement, name: string) =>
  cards(container).find(
    (card) => card.querySelector(".repo-card__name")?.textContent === name,
  )!;
const countText = (container: HTMLElement) =>
  container.querySelector(".repos__count")?.textContent;

describe("grid", () => {
  test("a row per repo in the order sent and a column per requirement in the order sent", async () => {
    await renderLoaded();
    expect(
      gridRows().map(
        (row) => row.querySelector(".repo-grid__name")?.textContent,
      ),
    ).toEqual([
      "playola",
      "playola-radio-ios",
      "playola-radio-android",
      "marge-web",
      "factory",
    ]);
    const heads = within(grid())
      .getAllByRole("columnheader")
      .map((th) => th.querySelector(".repo-grid__head-title")?.textContent)
      .filter(Boolean);
    expect(heads).toEqual(requirements().map((r) => r.title));
  });

  test("each cell's label says met, missing or not checked yet", async () => {
    await renderLoaded();
    const ios = gridRowOf("playola-radio-ios");
    expect(within(ios).getByRole("img", { name: "Push access: missing" }));
    expect(within(ios).getByRole("img", { name: "Greptile: met" }));
    const factory = gridRowOf("factory");
    expect(
      within(factory).getByRole("img", {
        name: "Design canvas: not checked yet",
      }),
    );
  });

  test("rows end in N missing, All met or Not checked yet", async () => {
    await renderLoaded(
      reposResponse({
        repos: [
          watched("playola", []),
          watched("marge-web", ["qa_section", "agent_instructions"]),
          watched(
            "factory",
            [],
            {},
            requirements()
              .map((r) => r.id)
              .slice(0, 5),
          ),
        ],
      }),
    );
    const end = (name: string) =>
      gridRowOf(name).querySelector(".end-label")?.textContent;
    expect(end("playola")).toBe("All met");
    expect(end("marge-web")).toBe("2 missing");
    expect(end("factory")).toBe("Not checked yet");
  });

  test("the count line counts all met, missing something and the requirements", async () => {
    const { container } = await renderLoaded();
    expect(countText(container)).toBe(
      "All met 1·Missing something 4·6 requirements",
    );
  });

  test("a requirement checked on some repos but not all, or on none, reads New · not checked", async () => {
    const ids = requirements().map((r) => r.id);
    await renderLoaded(
      reposResponse({
        requirements: [
          ...requirements(),
          {
            id: "run_script",
            title: "Run script",
            description: "A script runs the app.",
            scope: "repo",
          },
          {
            id: "license",
            title: "License",
            description: "A license file.",
            scope: "repo",
          },
        ],
        repos: [
          watched("playola", [], {}, [...ids, "run_script"]),
          watched("marge-web", ["run_script"], {}, [...ids, "run_script"]),
          watched("factory", [], {}, ids),
        ],
      }),
    );
    const kinds = within(grid())
      .getAllByRole("columnheader")
      .map((th) => th.querySelector(".repo-grid__head-kind")?.textContent)
      .filter(Boolean);
    expect(kinds).toEqual([
      "GitHub · you fix",
      "GitHub · you fix",
      "In repo · prompt",
      "In repo · prompt",
      "In repo · prompt",
      "In repo · prompt",
      "New · not checked",
      "New · not checked",
    ]);
  });

  test("clicking a cell opens the repo", async () => {
    await renderLoaded();
    const cell = within(gridRowOf("marge-web")).getByRole("img", {
      name: "QA section: missing",
    });
    fireEvent.click(cell);
    expect(window.location.pathname).toBe(
      "/factory/repos/playola-radio/marge-web",
    );
  });

  test("a modified click on a row doesn't open the repo", async () => {
    await renderLoaded();
    fireEvent.click(gridRowOf("marge-web").cells[2], { metaKey: true });
    expect(window.location.pathname).toBe("/factory/repos");
  });

  test("the legend reads Met, Missing and Not checked yet", async () => {
    await renderLoaded();
    expect(screen.getByRole("list", { name: "Legend" })).toHaveTextContent(
      "MetMissing–Not checked yet",
    );
  });
});

describe("links", () => {
  test("the row's name links to the repo's page", async () => {
    await renderLoaded();
    expect(
      within(grid()).getByRole("link", { name: "playola-radio-ios" }),
    ).toHaveAttribute("href", "/factory/repos/playola-radio/playola-radio-ios");
  });

  test("GitHub ↗ opens the repo on GitHub in a new tab, outside the row's link, and leaves the page where it is", async () => {
    await renderLoaded();
    const row = gridRowOf("playola-radio-ios");
    const github = within(row).getByRole("link", { name: "GitHub" });
    const name = within(row).getByRole("link", { name: "playola-radio-ios" });
    expect(github).toHaveAttribute(
      "href",
      "https://github.com/playola-radio/playola-radio-ios",
    );
    expect(github).toHaveAttribute("target", "_blank");
    expect(github).toHaveAttribute("rel", "noopener noreferrer");
    expect(name).not.toContainElement(github);
    github.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(github);
    expect(window.location.pathname).toBe("/factory/repos");
  });
});

describe("phone cards", () => {
  test("show N of M met, what's missing and what isn't checked yet, only when there is any", async () => {
    const { container } = await renderLoaded();
    const playola = cardOf(container, "playola");
    expect(playola).toHaveTextContent("6 of 6 met");
    expect(playola.querySelector(".repo-card__missing")).toBeNull();
    expect(playola.querySelector(".repo-card__unchecked")).toBeNull();
    expect(playola).toHaveTextContent("base develop · checked 3 min ago");

    const factory = cardOf(container, "factory");
    expect(factory).toHaveTextContent("2 of 6 met");
    expect(factory.querySelector(".repo-card__missing")).toHaveTextContent(
      "Missing: Agent instructions, QA section, Demo env",
    );
    expect(factory.querySelector(".repo-card__unchecked")).toHaveTextContent(
      "Not checked yet: Design canvas",
    );
  });

  test("tapping the card opens the repo, and GitHub ↗ opens GitHub instead", async () => {
    const { container } = await renderLoaded();
    const card = cardOf(container, "marge-web");
    const github = within(card).getByRole("link", { name: "GitHub" });
    expect(github).toHaveAttribute(
      "href",
      "https://github.com/playola-radio/marge-web",
    );
    expect(github).toHaveAttribute("target", "_blank");
    const name = within(card).getByRole("link", { name: "marge-web" });
    expect(name).not.toContainElement(github);
    fireEvent.click(name);
    expect(window.location.pathname).toBe(
      "/factory/repos/playola-radio/marge-web",
    );
  });
});

describe("states", () => {
  test("loading shows skeletons and no update time", () => {
    get.mockReturnValue(new Promise(() => {}));
    const { container } = renderApp("/factory/repos");
    expect(screen.getByLabelText("Loading the repos")).toBeInTheDocument();
    expect(container.querySelector(".repos__updated")).toBeNull();
  });

  test("couldn't load, then Try again loads", async () => {
    get.mockRejectedValueOnce(networkError());
    renderApp("/factory/repos");
    expect(
      await screen.findByText("Couldn't load the repos"),
    ).toBeInTheDocument();
    get.mockResolvedValue({ data: reposResponse() });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  test("a 404 from the server reads as couldn't load", async () => {
    get.mockRejectedValueOnce(httpError(404, {}));
    renderApp("/factory/repos");
    expect(
      await screen.findByText("Couldn't load the repos"),
    ).toBeInTheDocument();
  });

  test("not connected, even with an old report, shows no banner, update time or count line", async () => {
    const { container } = await renderLoaded(notConnected());
    expect(screen.getByText("Not connected yet")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(container.querySelector(".repos__updated")).toBeNull();
    expect(container.querySelector(".repos__count")).toBeNull();
  });

  test("no repos shows its panel with the update time and no count line", async () => {
    const { container } = await renderLoaded(reposResponse({ repos: [] }));
    expect(screen.getByText("No factory repos yet")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Add a repo to have the factory check it and start building there.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Updated 12 s ago")).toBeInTheDocument();
    expect(container.querySelector(".repos__count")).toBeNull();
  });

  test("the banner shows just over 3 minutes and not at exactly 3", async () => {
    const { unmount } = await renderLoaded(
      reposResponse({ receivedAt: ago(3 * MIN) }),
    );
    expect(screen.queryByRole("status")).toBeNull();
    unmount();

    await renderLoaded(reposResponse({ receivedAt: ago(3 * MIN + SEC) }));
    const banner = screen.getByRole("status");
    expect(banner).toHaveTextContent(
      "The factory machine hasn't reported for 3 min.",
    );
    expect(banner).toHaveTextContent(
      "These checks are from its last report. A repo you add waits until it reports again.",
    );
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  test("Add repo links to the form when loaded, out of date included", async () => {
    const { unmount } = await renderLoaded();
    expect(screen.getByRole("link", { name: "Add repo" })).toHaveAttribute(
      "href",
      "/factory/repos/add",
    );
    unmount();
    await renderLoaded(reposResponse({ receivedAt: ago(14 * MIN) }));
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add repo" })).toHaveAttribute(
      "href",
      "/factory/repos/add",
    );
  });

  test("Add repo shows above the no-repos panel", async () => {
    await renderLoaded(reposResponse({ repos: [] }));
    expect(screen.getByText("No factory repos yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add repo" })).toBeInTheDocument();
  });

  test("there is no Add repo while loading, on error or when not connected", async () => {
    get.mockReturnValue(new Promise(() => {}));
    const loading = renderApp("/factory/repos");
    expect(screen.queryByRole("link", { name: "Add repo" })).toBeNull();
    loading.unmount();

    get.mockReset();
    get.mockRejectedValue(networkError());
    const failed = renderApp("/factory/repos");
    await screen.findByText("Couldn't load the repos");
    expect(screen.queryByRole("link", { name: "Add repo" })).toBeNull();
    failed.unmount();

    await renderLoaded(notConnected());
    expect(screen.getByText("Not connected yet")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Add repo" })).toBeNull();
  });

  test("signed out goes to sign-in and comes back here", () => {
    localStorage.clear();
    renderApp("/factory/repos");
    expect(window.location.search).toBe("?redirectTo=%2Ffactory%2Frepos");
  });

  test("a 401 clears the session and returns to sign-in for this page", async () => {
    get.mockRejectedValue(httpError(401, { error: "unauthorized" }));
    renderApp("/factory/repos");
    expect(
      await screen.findByRole("button", { name: /sign in with google/i }),
    ).toBeInTheDocument();
    expect(localStorage.length).toBe(0);
    expect(window.location.search).toBe("?redirectTo=%2Ffactory%2Frepos");
  });
});

test("the header leads back to the factory", async () => {
  await renderLoaded();
  expect(
    screen.getAllByRole("link", { name: "Software Factory" })[0],
  ).toHaveAttribute("href", "/factory");
});
