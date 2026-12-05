import { act, fireEvent, screen, within } from "@testing-library/react";
import axios from "axios";
import { saveSession } from "../../utils/session";
import { renderApp } from "../../test/renderApp";
import { makeToken } from "../../test/tokens";
import { httpError, networkError } from "../../test/axios";
import {
  ASK_THREADS,
  MIN,
  buildsResponse,
  receivedAgo,
  readAbandoned,
  recordedShows,
} from "../../test/factoryHistoryFixtures";
import type { BuildsResponse } from "../../Services/FactoryService";

vi.mock("@react-oauth/google", () => import("../../test/googleOAuthMock"));
vi.mock("axios", async (importOriginal) => {
  const actual = await importOriginal<typeof import("axios")>();
  return { ...actual, default: { ...actual.default, get: vi.fn() } };
});

const get = vi.mocked(axios.get);
const plain = (text: string | null) => (text ?? "").replace(/\u202f/g, " ");

beforeEach(() => {
  localStorage.clear();
  get.mockReset();
  saveSession(makeToken({ email: "brian@playola.fm" }));
});

afterEach(() => {
  vi.useRealTimers();
});

async function renderLoaded(data: BuildsResponse = buildsResponse()) {
  get.mockResolvedValue({ data });
  const view = renderApp("/factory/history");
  await screen.findByRole("heading", { level: 1, name: "History" });
  await act(async () => {});
  return view;
}

const group = (name: string) =>
  screen.getByRole("heading", { level: 2, name })
    .nextElementSibling as HTMLElement;
const rowNames = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((row) => row.getAttribute("aria-label"));
const rowOf = (name: string) => screen.getAllByRole("listitem", { name })[0];

describe("list", () => {
  test("rows come in the order sent, In flight above Ended", async () => {
    await renderLoaded();
    expect(rowNames(group("In flight"))).toEqual([
      "014 Recorded shows",
      "001 Remove station requirements",
    ]);
    expect(rowNames(group("Ended"))).toEqual([
      "004 Pr reviewer ask threads",
      "003 Pr reviewer read",
      "003 Space check",
    ]);
    const flying = screen.getByRole("heading", { name: "In flight" });
    const ended = screen.getByRole("heading", { name: "Ended" });
    expect(
      flying.compareDocumentPosition(ended) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  test("a group with no builds has no heading", async () => {
    const { unmount } = await renderLoaded(buildsResponse({ inFlight: [] }));
    expect(screen.queryByRole("heading", { name: "In flight" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Ended" })).toBeInTheDocument();
    unmount();

    await renderLoaded(buildsResponse({ ended: [] }));
    expect(screen.queryByRole("heading", { name: "Ended" })).toBeNull();
    expect(
      screen.getByRole("heading", { name: "In flight" }),
    ).toBeInTheDocument();
  });

  test("a row shows status, design, short repo, start and took so far in flight", async () => {
    await renderLoaded();
    const row = rowOf("014 Recorded shows");
    expect(within(row).getByText("Needs you")).toHaveClass(
      "chip",
      "role-attention",
    );
    expect(within(row).getByText("014 Recorded shows")).toBeInTheDocument();
    expect(within(row).getAllByText("playola")).not.toHaveLength(0);
    expect(within(row).queryByText("playola-radio/playola")).toBeNull();
    expect(plain(row.textContent)).toContain("Nov 27, 10:15 AM");
    expect(row).toHaveTextContent("9 h 40 min so far");
  });

  test("an ended row's took has no so far", async () => {
    await renderLoaded();
    const row = rowOf("003 Pr reviewer read");
    expect(row).toHaveTextContent("22 h 48 min");
    expect(row).not.toHaveTextContent("so far");
    expect(plain(row.textContent)).toContain("Nov 23, 12:32 PM");
  });

  test("no pull requests shows —", async () => {
    await renderLoaded();
    expect(within(rowOf("003 Space check")).getByText("—")).toBeInTheDocument();
  });
});

describe("links", () => {
  test("the row's title links to its build page", async () => {
    await renderLoaded();
    expect(
      within(rowOf("004 Pr reviewer ask threads")).getByRole("link", {
        name: "004 Pr reviewer ask threads",
      }),
    ).toHaveAttribute("href", `/factory/builds/${ASK_THREADS}`);
  });

  test("clicking a title opens the build page", async () => {
    await renderLoaded();
    get.mockReturnValue(new Promise(() => {}));
    fireEvent.click(
      within(rowOf("003 Pr reviewer read")).getByRole("link", {
        name: "003 Pr reviewer read",
      }),
    );
    expect(window.location.pathname).toBe(
      `/factory/builds/${readAbandoned().runId}`,
    );
  });

  test("a linked pill opens GitHub in a new tab, with its outcome in its name", async () => {
    await renderLoaded();
    const pill = within(rowOf("004 Pr reviewer ask threads")).getByRole(
      "link",
      { name: "#33, merged, opens GitHub in a new tab" },
    );
    expect(pill).toHaveAttribute(
      "href",
      "https://github.com/playola-radio/marge-web/pull/33",
    );
    expect(pill).toHaveAttribute("target", "_blank");
    expect(pill).toHaveAttribute("rel", "noopener noreferrer");
    expect(pill).toHaveClass("pill--merged");
    expect(pill).toHaveTextContent("#33");
    expect(pill.textContent).toContain("↗");
  });

  test("each outcome is in the pill, linked or not", async () => {
    await renderLoaded();
    const row = rowOf("003 Pr reviewer read");
    expect(
      within(row).getByRole("link", {
        name: "#25, closed, opens GitHub in a new tab",
      }),
    ).toHaveClass("pill--closed");
    expect(
      within(rowOf("014 Recorded shows")).getByRole("link", {
        name: "#1172, opened, opens GitHub in a new tab",
      }),
    ).toHaveClass("pill--opened");
    const merged = within(row).getByText(
      (_c, el) =>
        el?.textContent === "PR 1, merged" && el.classList.contains("pill"),
    );
    expect(merged.tagName).toBe("SPAN");
    expect(merged).toHaveClass("pill--merged");
    const never = within(row).getByText(
      (_c, el) =>
        el?.textContent === "PR 3, not opened" && el.classList.contains("pill"),
    );
    expect(never).toHaveClass("pill--not-opened");
  });

  test("a pill without a link is not a link", async () => {
    await renderLoaded();
    const row = rowOf("003 Pr reviewer read");
    expect(within(row).getAllByRole("link")).toHaveLength(2);
    expect(within(row).queryByRole("link", { name: /PR 1/ })).toBeNull();
  });

  test("ended builds show Done, Abandoned or No outcome", async () => {
    await renderLoaded();
    expect(
      within(rowOf("004 Pr reviewer ask threads")).getByText("Done"),
    ).toHaveClass("role-complete");
    expect(
      within(rowOf("003 Pr reviewer read")).getByText("Abandoned"),
    ).toHaveClass("chip--abandoned");
    expect(
      within(rowOf("003 Space check")).getByText("No outcome"),
    ).toHaveClass("chip--none");
  });
});

describe("states", () => {
  test("shows the loading placeholder until the answer", () => {
    get.mockReturnValue(new Promise(() => {}));
    renderApp("/factory/history");
    expect(screen.getByLabelText("Loading the history")).toHaveAttribute(
      "aria-busy",
      "true",
    );
    expect(
      screen.getByText("Builds the factory has reported"),
    ).toBeInTheDocument();
  });

  test("nothing to list says No builds recorded", async () => {
    await renderLoaded(
      buildsResponse({ inFlight: [], ended: [], snapshotReceivedAt: null }),
    );
    expect(screen.getByText("No builds recorded")).toBeInTheDocument();
    expect(
      screen.getByText("A build appears here once the factory reports it."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "In flight" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Ended" })).toBeNull();
  });

  test("couldn't load, then Try again loads the page", async () => {
    get.mockRejectedValueOnce(httpError(500, { error: "internal_error" }));
    renderApp("/factory/history");
    expect(
      await screen.findByText("Couldn't load the history"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "marge's server didn't answer. Nothing has changed in the factory itself.",
      ),
    ).toBeInTheDocument();
    get.mockResolvedValueOnce({ data: buildsResponse() });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("014 Recorded shows")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load the history")).toBeNull();
  });

  test("the error panel stays until the retry answers, and a second press does nothing", async () => {
    get.mockRejectedValueOnce(networkError());
    renderApp("/factory/history");
    await screen.findByText("Couldn't load the history");
    let answer: (value: { data: BuildsResponse }) => void = () => {};
    get.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText("Couldn't load the history")).toBeInTheDocument();
    expect(screen.queryByLabelText("Loading the history")).toBeNull();
    expect(get).toHaveBeenCalledTimes(2);
    await act(async () => answer({ data: buildsResponse() }));
    expect(screen.getByText("014 Recorded shows")).toBeInTheDocument();
  });

  test("the cap note shows only when truncated", async () => {
    const note = "Showing the 100 most recent ended builds.";
    const { unmount } = await renderLoaded();
    expect(screen.queryByText(note)).toBeNull();
    unmount();
    await renderLoaded(buildsResponse({ truncated: true }));
    const shown = screen.getByText(note);
    expect(
      group("Ended").compareDocumentPosition(shown) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  test.each([
    ["just over 3 minutes", receivedAgo(3 * MIN + 1000), true],
    ["exactly 3 minutes", receivedAgo(3 * MIN), false],
    ["no report", null, false],
  ])("with %s the banner shows: %s", async (_l, at, shown) => {
    await renderLoaded(buildsResponse({ snapshotReceivedAt: at }));
    expect(
      screen.queryByText("The factory machine hasn't reported for 3 min."),
    ).toEqual(shown ? expect.anything() : null);
  });

  test("out of date dims nothing", async () => {
    const { container } = await renderLoaded(
      buildsResponse({ snapshotReceivedAt: receivedAgo(14 * MIN) }),
    );
    expect(
      screen.getByText("The factory machine hasn't reported for 14 min."),
    ).toBeInTheDocument();
    expect(container.querySelector("[class*='dimmed']")).toBeNull();
  });

  test("asks once and never polls", async () => {
    vi.useFakeTimers();
    get.mockResolvedValue({ data: buildsResponse() });
    renderApp("/factory/history");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * MIN);
    });
    expect(screen.getByText("014 Recorded shows")).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(
      expect.stringMatching(/\/v1\/factory\/builds$/),
      expect.anything(),
    );
  });
});

describe("header", () => {
  test("crumbs lead back to marge and the factory; on a phone, Factory", async () => {
    await renderLoaded();
    expect(screen.getByRole("link", { name: "marge" })).toHaveAttribute(
      "href",
      "/home",
    );
    expect(
      screen.getByRole("link", { name: "Software Factory" }),
    ).toHaveAttribute("href", "/factory");
    expect(screen.getByRole("link", { name: "Factory" })).toHaveAttribute(
      "href",
      "/factory",
    );
    expect(screen.queryByRole("link", { name: "History" })).toBeNull();
    expect(screen.getByText("brian@playola.fm")).toBeInTheDocument();
  });
});

describe("session", () => {
  test("signed out goes to sign-in with the page to come back to", () => {
    localStorage.clear();
    renderApp("/factory/history");
    expect(window.location.pathname).toBe("/");
    expect(window.location.search).toBe("?redirectTo=%2Ffactory%2Fhistory");
  });

  test("a 401 clears the session and goes to sign-in", async () => {
    get.mockRejectedValueOnce(httpError(401, { error: "unauthorized" }));
    renderApp("/factory/history");
    expect(
      await screen.findByRole("button", { name: /sign in with google/i }),
    ).toBeInTheDocument();
    expect(localStorage.getItem("token")).toBeNull();
    expect(window.location.search).toBe("?redirectTo=%2Ffactory%2Fhistory");
  });

  test("signing in with that address comes back to History", async () => {
    get.mockResolvedValue({ data: buildsResponse() });
    renderApp("/?redirectTo=%2Ffactory%2Fhistory");
    expect(window.location.pathname).toBe("/factory/history");
    expect(
      await screen.findByRole("heading", { level: 1, name: "History" }),
    ).toBeInTheDocument();
  });
});

test("a row is labelled with its title", async () => {
  await renderLoaded();
  expect(rowOf(recordedShows().title)).toHaveAttribute(
    "aria-label",
    "014 Recorded shows",
  );
});
