import { StrictMode } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import axios from "axios";
import App from "../../App";
import { saveSession } from "../../utils/session";
import { renderApp } from "../../test/renderApp";
import { makeToken } from "../../test/tokens";
import { httpError, networkError } from "../../test/axios";
import {
  MIN,
  READ_ABANDONED,
  STATION_REQS,
  abandonedDetail,
  buildResponse,
  needsYouDetail,
  receivedAgo,
} from "../../test/factoryHistoryFixtures";
import type { BuildResponse } from "../../Services/FactoryService";

vi.mock("@react-oauth/google", () => import("../../test/googleOAuthMock"));
vi.mock("axios", async (importOriginal) => {
  const actual = await importOriginal<typeof import("axios")>();
  return { ...actual, default: { ...actual.default, get: vi.fn() } };
});

const get = vi.mocked(axios.get);
const plain = (text: string | null) => (text ?? "").replace(/\u202f/g, " ");
const ABANDONED_PATH = `/factory/builds/${READ_ABANDONED}`;
const NEEDS_YOU_PATH = `/factory/builds/${STATION_REQS}`;

beforeEach(() => {
  localStorage.clear();
  get.mockReset();
  saveSession(makeToken({ email: "brian@playola.fm" }));
});

async function renderLoaded(
  data: BuildResponse = buildResponse(),
  path = `/factory/builds/${data.build.runId}`,
) {
  get.mockResolvedValue({ data });
  const view = renderApp(path);
  await screen.findByRole("heading", { level: 1, name: data.build.title });
  return view;
}

const meta = () => plain(screen.getByTestId("build-meta").textContent);
const pullRequests = () =>
  screen.getByRole("list", { name: "Pull requests" }) as HTMLElement;
const prRow = (n: number) =>
  within(pullRequests()).getAllByRole("listitem")[n - 1];

describe("title", () => {
  test("an ended build shows its title, chip, full repo, start and Took", async () => {
    await renderLoaded();
    expect(
      screen.getByRole("heading", { level: 1, name: "003 Pr reviewer read" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Abandoned")).toHaveClass(
      "chip",
      "chip--abandoned",
    );
    expect(meta()).toBe(
      "playola-radio/marge-web · Started Nov 23, 12:32 PM · Took 22 h 48 min",
    );
  });

  test("a build in flight shows so far without Took, and its reason", async () => {
    await renderLoaded(buildResponse(needsYouDetail()));
    expect(screen.getByText("Needs you")).toHaveClass("chip", "role-attention");
    expect(meta()).toBe(
      "playola-radio/playola · Started Nov 29, 2:24 PM · 14 h 8 min so far",
    );
    expect(meta()).not.toContain("Took");
    expect(
      screen.getByText("Reviews answered. Ready for you to merge."),
    ).toBeInTheDocument();
  });

  test("an empty reason shows nothing", async () => {
    const build = needsYouDetail();
    build.live = { label: "Running", role: "active", reason: "" };
    await renderLoaded(buildResponse(build));
    expect(screen.queryByTestId("build-reason")).toBeNull();
  });

  test("an ended build has no reason", async () => {
    await renderLoaded();
    expect(screen.queryByTestId("build-reason")).toBeNull();
  });

  test("Done and No outcome chips", async () => {
    const done = abandonedDetail();
    done.outcome = "finished";
    const { unmount } = await renderLoaded(buildResponse(done));
    expect(screen.getByText("Done")).toHaveClass("chip", "role-complete");
    unmount();
    const none = abandonedDetail();
    none.outcome = null;
    await renderLoaded(buildResponse(none));
    expect(screen.getByText("No outcome")).toHaveClass("chip", "chip--none");
  });
});

describe("pull requests", () => {
  test("each pull request shows its number and outcome, in order", async () => {
    await renderLoaded();
    const rows = within(pullRequests()).getAllByRole("listitem");
    expect(rows).toHaveLength(4);
    expect(within(rows[0]).getByText("PR 1")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Merged")).toHaveClass("pill--merged");
    expect(within(rows[1]).getByText("Closed")).toHaveClass("pill--closed");
    expect(within(rows[2]).getByText("Opened")).toHaveClass("pill--opened");
    expect(within(rows[3]).getByText("Not opened")).toHaveClass(
      "pill--not-opened",
    );
  });

  test("a stored link opens the pull request on GitHub in a new tab", async () => {
    await renderLoaded();
    const link = within(prRow(2)).getByRole("link", {
      name: "#25 on GitHub, opens in a new tab",
    });
    expect(link).toHaveAttribute(
      "href",
      "https://github.com/playola-radio/marge-web/pull/25",
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link.textContent).toBe("#25 on GitHub ↗");
    expect(within(prRow(2)).queryByText(/No link stored/)).toBeNull();
  });

  test("no stored link but a search: Find on GitHub with its note", async () => {
    await renderLoaded();
    const link = within(prRow(1)).getByRole("link", {
      name: "Find on GitHub, opens in a new tab",
    });
    expect(link).toHaveAttribute(
      "href",
      abandonedDetail().prs[0].searchUrl as string,
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link.textContent).toBe("Find on GitHub ↗");
    expect(
      within(prRow(1)).getByText(
        "No link stored · searches branch across attempts",
      ),
    ).toBeInTheDocument();
  });

  test("neither a link nor a search: No link stored, and no link", async () => {
    await renderLoaded();
    expect(within(prRow(3)).getByText("No link stored")).toBeInTheDocument();
    expect(within(prRow(3)).queryByRole("link")).toBeNull();
  });

  test("Not opened has no link and no note", async () => {
    await renderLoaded();
    expect(within(prRow(4)).queryByRole("link")).toBeNull();
    expect(within(prRow(4)).queryByText(/No link stored/)).toBeNull();
  });

  test("no pull requests says so", async () => {
    const build = abandonedDetail();
    build.prs = [];
    await renderLoaded(buildResponse(build));
    expect(screen.getByText("No pull requests recorded.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Pull requests" })).toBeNull();
  });
});

describe("timeline", () => {
  test("every event in the order sent, under day headings", async () => {
    await renderLoaded();
    const days = screen.getAllByRole("heading", { level: 3 });
    expect(days.map((d) => d.textContent)).toEqual(["Nov 24", "Nov 23"]);
    const firstDay = days[0].nextElementSibling as HTMLElement;
    const secondDay = days[1].nextElementSibling as HTMLElement;
    expect(
      within(firstDay)
        .getAllByRole("listitem")
        .map((li) => plain(li.textContent)),
    ).toEqual(["11:20 AMBuildDesign abandoned"]);
    expect(
      within(secondDay)
        .getAllByRole("listitem")
        .map((li) => plain(li.textContent)),
    ).toEqual([
      "5:23 PMPR 2PR closed",
      "5:22 PMPR 2PR needs attention",
      "5:20 PMPR 2PR needs attention",
      "12:32 PMBuildDesign claimed",
    ]);
  });

  test("an unknown event type is shown in its own words", async () => {
    const data = buildResponse();
    data.events = [
      {
        id: "x",
        at: "2026-11-24T11:20:00.000Z",
        pr: 3,
        type: "gate did not run",
      },
    ];
    await renderLoaded(data);
    expect(screen.getByText("Gate did not run")).toBeInTheDocument();
  });
});

describe("states", () => {
  test("loading shows the placeholder, and the crumbs stop at a linked History", () => {
    get.mockReturnValue(new Promise(() => {}));
    renderApp(ABANDONED_PATH);
    expect(screen.getByLabelText("Loading the build")).toHaveAttribute(
      "aria-busy",
      "true",
    );
    expect(screen.getAllByRole("link", { name: "History" })[0]).toHaveAttribute(
      "href",
      "/factory/history",
    );
    expect(screen.queryByText("003 Pr reviewer read")).toBeNull();
  });

  test.each([400, 404])(
    "a %s says No such build, and All builds opens History",
    async (status) => {
      get.mockRejectedValueOnce(httpError(status, { error: "not_found" }));
      renderApp("/factory/builds/not-a-run");
      expect(await screen.findByText("No such build")).toBeInTheDocument();
      expect(
        screen.getByText(
          "The factory hasn't reported a build at this address.",
        ),
      ).toBeInTheDocument();
      expect(screen.getAllByRole("link", { name: "History" })).not.toHaveLength(
        0,
      );
      get.mockReturnValue(new Promise(() => {}));
      fireEvent.click(screen.getByRole("link", { name: "All builds" }));
      expect(window.location.pathname).toBe("/factory/history");
    },
  );

  test("couldn't load, then Try again loads the page", async () => {
    get.mockRejectedValueOnce(networkError());
    renderApp(ABANDONED_PATH);
    expect(
      await screen.findByText("Couldn't load this build"),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "History" })[0]).toHaveAttribute(
      "href",
      "/factory/history",
    );
    get.mockResolvedValueOnce({ data: buildResponse() });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "003 Pr reviewer read",
      }),
    ).toBeInTheDocument();
  });

  test("a build in flight shows the banner when out of date, dimming nothing", async () => {
    const { container } = await renderLoaded(
      buildResponse(needsYouDetail(), {
        snapshotReceivedAt: receivedAgo(14 * MIN),
      }),
    );
    expect(
      screen.getByText("The factory machine hasn't reported for 14 min."),
    ).toBeInTheDocument();
    expect(container.querySelector("[class*='dimmed']")).toBeNull();
  });

  test("an ended build shows no banner", async () => {
    await renderLoaded(
      buildResponse(abandonedDetail(), {
        snapshotReceivedAt: receivedAgo(14 * MIN),
      }),
    );
    expect(screen.queryByText(/hasn't reported for/)).toBeNull();
  });

  test("asks for this build by its id", async () => {
    await renderLoaded();
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(
      expect.stringMatching(
        new RegExp(`/v1/factory/builds/${READ_ABANDONED}$`),
      ),
      expect.anything(),
    );
  });

  test("changing the run loads the new one and ignores the old one's late answer", async () => {
    let answerOld: (value: { data: BuildResponse }) => void = () => {};
    get.mockReturnValueOnce(
      new Promise((resolve) => {
        answerOld = resolve;
      }),
    );
    get.mockResolvedValueOnce({ data: buildResponse(needsYouDetail()) });
    renderApp(ABANDONED_PATH);
    await act(async () => {
      window.history.pushState({}, "", NEEDS_YOU_PATH);
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "001 Remove station requirements",
      }),
    ).toBeInTheDocument();
    await act(async () => answerOld({ data: buildResponse() }));
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "001 Remove station requirements",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText("003 Pr reviewer read")).toBeNull();
  });

  test("inside StrictMode it still reaches the loaded state", async () => {
    get.mockResolvedValue({ data: buildResponse() });
    window.history.pushState({}, "", ABANDONED_PATH);
    render(
      <StrictMode>
        <App scriptLoadFailed={false} />
      </StrictMode>,
    );
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "003 Pr reviewer read",
      }),
    ).toBeInTheDocument();
  });
});

describe("header", () => {
  test("crumbs: marge, Software Factory, History, then the title as text", async () => {
    await renderLoaded();
    const nav = screen.getByRole("navigation");
    expect(within(nav).getByRole("link", { name: "marge" })).toHaveAttribute(
      "href",
      "/home",
    );
    expect(
      within(nav).getByRole("link", { name: "Software Factory" }),
    ).toHaveAttribute("href", "/factory");
    const history = within(nav).getAllByRole("link", { name: "History" });
    expect(history).toHaveLength(2);
    history.forEach((link) =>
      expect(link).toHaveAttribute("href", "/factory/history"),
    );
    expect(
      within(nav).queryByRole("link", { name: "003 Pr reviewer read" }),
    ).toBeNull();
    expect(within(nav).getByText("003 Pr reviewer read")).toHaveClass(
      "factory__crumb--here",
    );
  });
});

describe("session", () => {
  test("a 401 goes to sign-in with this page's address", async () => {
    get.mockRejectedValueOnce(httpError(401, { error: "unauthorized" }));
    renderApp(ABANDONED_PATH);
    expect(
      await screen.findByRole("button", { name: /sign in with google/i }),
    ).toBeInTheDocument();
    expect(localStorage.getItem("token")).toBeNull();
    expect(window.location.search).toBe(
      `?redirectTo=${encodeURIComponent(ABANDONED_PATH)}`,
    );
  });
});
