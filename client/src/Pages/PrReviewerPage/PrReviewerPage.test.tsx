import { act, fireEvent, screen, within } from "@testing-library/react";
import axios from "axios";
import { saveSession } from "../../utils/session";
import { renderApp } from "../../test/renderApp";
import { makeToken } from "../../test/tokens";
import { httpError, networkError } from "../../test/axios";
import {
  BASE_B,
  HEAD_A,
  HEAD_B,
  README_TEXT,
  RUN_A,
  RUN_B,
  fixtureDocument,
  latest,
  makeRun,
  mixedDocument,
} from "../../test/prReviewerFixtures";
import type {
  ChaptersDocument,
  ChaptersResponse,
  LatestResponse,
  Run,
  Thread,
  ThreadAnchor,
} from "../../Services/PrReviewerService";

vi.mock("@react-oauth/google", () => import("../../test/googleOAuthMock"));
vi.mock("axios", async (importOriginal) => {
  const actual = await importOriginal<typeof import("axios")>();
  return {
    ...actual,
    default: {
      ...actual.default,
      get: vi.fn(),
      post: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
    },
  };
});

const get = vi.mocked(axios.get);
const post = vi.mocked(axios.post);
const put = vi.mocked(axios.put);
const del = vi.mocked(axios.delete);

const PAGE = "/pr-reviewer/playola-radio/playola/pulls/123";

/** The fake API: one mock per endpoint, answering with the response body. */
const api = {
  latest: vi.fn<() => Promise<LatestResponse>>(),
  create: vi.fn<() => Promise<Run>>(),
  poll: vi.fn<(runId: string) => Promise<Run>>(),
  retry: vi.fn<(runId: string) => Promise<Run>>(),
  chapters: vi.fn<(runId: string) => Promise<ChaptersResponse>>(),
  file: vi.fn<
    (runId: string, path: string) => Promise<{ path: string; text: string }>
  >(),
  mark: vi.fn<(runId: string, key: string) => Promise<void>>(),
  unmark: vi.fn<(runId: string, key: string) => Promise<void>>(),
  threads: vi.fn<() => Promise<Thread[]>>(),
  ask: vi.fn<
    (
      runId: string,
      body: { anchor: ThreadAnchor; question: string },
    ) => Promise<Thread>
  >(),
  message:
    vi.fn<
      (
        runId: string,
        threadId: string,
        body: { question: string },
      ) => Promise<Thread>
    >(),
  resolve: vi.fn<(runId: string, threadId: string) => Promise<void>>(),
  reopen: vi.fn<(runId: string, threadId: string) => Promise<void>>(),
};

const runIdOf = (url: string) => /\/runs\/([^/]+)/.exec(url)![1];
const threadIdOf = (url: string) => /\/threads\/([^/]+)/.exec(url)![1];
const keyOf = (url: string) =>
  decodeURIComponent(/\/chapters\/([^/]+)\/reviewed$/.exec(url)![1]);

function wireApi() {
  get.mockImplementation(async (url: string, config?: { params?: unknown }) => {
    if (url.endsWith("/runs/latest")) return { data: await api.latest() };
    if (url.endsWith("/threads"))
      return { data: { threads: await api.threads() } };
    if (url.endsWith("/chapters"))
      return { data: await api.chapters(runIdOf(url)) };
    if (url.endsWith("/files")) {
      const { path } = config!.params as { path: string };
      return { data: await api.file(runIdOf(url), path) };
    }
    return { data: { run: await api.poll(runIdOf(url)) } };
  });
  post.mockImplementation(async (url: string, body?: unknown) => {
    if (url.endsWith("/messages"))
      return {
        status: 201,
        data: {
          thread: await api.message(
            runIdOf(url),
            threadIdOf(url),
            body as { question: string },
          ),
        },
      };
    if (url.endsWith("/threads"))
      return {
        status: 201,
        data: {
          thread: await api.ask(
            runIdOf(url),
            body as { anchor: ThreadAnchor; question: string },
          ),
        },
      };
    if (url.endsWith("/retry"))
      return { data: { run: await api.retry(runIdOf(url)) } };
    return { data: { run: await api.create() } };
  });
  put.mockImplementation(async (url: string) => {
    if (url.endsWith("/resolved")) {
      await api.resolve(runIdOf(url), threadIdOf(url));
      return { status: 204 };
    }
    await api.mark(runIdOf(url), keyOf(url));
    return { status: 204 };
  });
  del.mockImplementation(async (url: string) => {
    if (url.endsWith("/resolved")) {
      await api.reopen(runIdOf(url), threadIdOf(url));
      return { status: 204 };
    }
    await api.unmark(runIdOf(url), keyOf(url));
    return { status: 204 };
  });
}

function chaptersOf(
  run: Run,
  document: ChaptersDocument = fixtureDocument(),
  reviewed: string[] = [],
): ChaptersResponse {
  return { run, document, reviewed };
}

const creates = () =>
  post.mock.calls.filter(([url]) => String(url).endsWith("/runs"));
const lookups = () =>
  get.mock.calls.filter(([url]) => String(url).endsWith("/runs/latest"));

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
  saveSession(makeToken({ email: "brian@playola.fm" }));
  wireApi();
  api.latest.mockResolvedValue(latest(makeRun()));
  api.chapters.mockImplementation(async (runId) =>
    chaptersOf(makeRun({ id: runId })),
  );
  api.file.mockImplementation(async (_runId, path) => ({
    path,
    text: README_TEXT,
  }));
  api.mark.mockResolvedValue(undefined);
  api.unmark.mockResolvedValue(undefined);
  api.threads.mockResolvedValue([]);
  api.resolve.mockResolvedValue(undefined);
  api.reopen.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

async function flush() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function renderReady() {
  const view = renderApp(PAGE);
  await screen.findByText("What this PR does");
  return view;
}

async function focusWindow() {
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
}

const reviewedButton = (headline: string) =>
  screen.getByRole("button", { name: `Reviewed: ${headline}` });
const chapterToggle = (headline: string) =>
  screen
    .getAllByRole("button", { name: new RegExp(`^${headline}`) })
    .find((b) => b.hasAttribute("aria-expanded"))!;
const CH1 = "Share one fixture repository and give setup more time";
const CH2 = "Retry flaky calls a bounded number of times";

/* ---------------- Generation flow ---------------- */

describe("first visit", () => {
  test("marks the PR merged when it was merged while the page sat in another tab", async () => {
    api.latest.mockResolvedValue(latest(null));
    renderApp(PAGE);
    const header = await screen.findByRole("region", { name: "Pull request" });
    expect(within(header).queryByText("Merged")).toBeNull();
    api.latest.mockResolvedValue(latest(null, { state: "merged" }));
    await focusWindow();
    expect(await within(header).findByText("Merged")).toBeInTheDocument();
  });

  test("ignores a stale focus lookup that finishes after Generate chapters pins a newer revision", async () => {
    api.latest.mockResolvedValueOnce(latest(null));
    renderApp(PAGE);
    const generate = await screen.findByRole("button", {
      name: "Generate chapters",
    });

    let releaseLookup!: (res: LatestResponse) => void;
    api.latest.mockImplementationOnce(
      () => new Promise<LatestResponse>((r) => (releaseLookup = r)),
    );
    await focusWindow();

    api.create.mockResolvedValue(
      makeRun({
        id: RUN_B,
        headSha: HEAD_B,
        status: "generating",
        progress: { stage: "outline" },
      }),
    );
    fireEvent.click(generate);
    await screen.findByText(/Outlining/);

    await act(async () => {
      releaseLookup(latest(null));
      await Promise.resolve();
    });
    expect(
      screen.queryByRole("button", { name: "Generate for latest" }),
    ).toBeNull();

    api.latest.mockResolvedValueOnce(
      latest(null, { state: "merged", currentHeadSha: HEAD_B }),
    );
    await focusWindow();
    const header = screen.getByRole("region", { name: "Pull request" });
    expect(await within(header).findByText("Merged")).toBeInTheDocument();
  });

  test("shows a merged PR with no chapters as merged, still ready to generate", async () => {
    api.latest.mockResolvedValue(latest(null, { state: "merged" }));
    renderApp(PAGE);
    const header = await screen.findByRole("region", { name: "Pull request" });
    expect(within(header).getByText("Merged")).toHaveClass("pr-state--merged");
    expect(
      screen.getByRole("button", { name: "Generate chapters" }),
    ).toBeEnabled();
  });

  test("with no run, starts nothing and shows the PR's size, description and files", async () => {
    api.latest.mockResolvedValue(latest(null));
    renderApp(PAGE);
    const preview = await screen.findByRole("region", {
      name: "Before generating",
    });
    expect(post).not.toHaveBeenCalled();
    expect(within(preview).getByText("@brian-keane")).toBeInTheDocument();
    expect(within(preview).getByText("2 files changed")).toBeInTheDocument();
    expect(within(preview).getByText("+52")).toBeInTheDocument();
    expect(within(preview).getByText("−9")).toBeInTheDocument();
    expect(
      within(preview).getByText("Cuts slow git setup out of the test suite."),
    ).toBeInTheDocument();
    const files = within(preview).getAllByRole("listitem");
    expect(files.map((f) => f.textContent)).toEqual([
      "test/setup.ts+40−7",
      "README.md+12−2",
    ]);
    expect(
      within(preview).queryByText(/GitHub lists only/),
    ).not.toBeInTheDocument();
  });

  test("says when GitHub listed only some of the changed files", async () => {
    api.latest.mockResolvedValue(latest(null, { changedFiles: 400 }));
    renderApp(PAGE);
    expect(
      await screen.findByText("GitHub lists only the first 2 of 400 files."),
    ).toBeInTheDocument();
  });

  test("still offers Generate chapters when an older server sends no preview", async () => {
    api.latest.mockResolvedValue(
      latest(null, { author: undefined, body: undefined, files: undefined }),
    );
    renderApp(PAGE);
    expect(
      await screen.findByRole("button", { name: "Generate chapters" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/files? changed/)).not.toBeInTheDocument();
  });

  test("a push while the reader was deciding doesn't mark the new run outdated", async () => {
    vi.useFakeTimers();
    api.latest.mockResolvedValue(latest(null));
    api.create.mockResolvedValue(
      makeRun({ status: "queued", headSha: HEAD_B, baseSha: BASE_B }),
    );
    renderApp(PAGE);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Generate chapters" }));
    await flush();
    expect(
      screen.getByText("Waiting to start generating chapters…"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/the PR has changed/)).not.toBeInTheDocument();
  });

  test("Generate chapters posts run creation, shows the stages, and polls until the chapters show", async () => {
    vi.useFakeTimers();
    api.latest.mockResolvedValue(latest(null));
    api.create.mockResolvedValue(makeRun({ status: "queued" }));
    renderApp(PAGE);
    await flush();
    expect(creates()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Generate chapters" }));
    await flush();
    expect(creates()).toHaveLength(1);
    expect(String(creates()[0][0])).toMatch(
      /\/v1\/pr-reviewer\/playola-radio\/playola\/pulls\/123\/runs$/,
    );
    expect(
      screen.getByText("Waiting to start generating chapters…"),
    ).toBeInTheDocument();
    expect(screen.getByText("Fetching the repo")).toBeInTheDocument();
    expect(screen.getByText("Summarizing")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Fix flaky tests by cutting slow git setup work",
      }),
    ).toBeInTheDocument();

    api.poll.mockResolvedValueOnce(
      makeRun({
        status: "generating",
        progress: { stage: "write", completedChapters: 1, totalChapters: 2 },
      }),
    );
    await advance(3_000);
    const current = screen.getByText("Writing chapters (1 of 2)");
    expect(current.closest("li")).toHaveAttribute("aria-current", "step");
    expect(screen.getByText("Outlining").closest("li")).toHaveClass(
      "progress__stage--done",
    );
    expect(
      screen.getByText(/generation keeps going on the server/),
    ).toBeInTheDocument();

    api.poll.mockResolvedValueOnce(makeRun({ status: "ready" }));
    await advance(3_000);
    expect(screen.getByText("What this PR does")).toBeInTheDocument();
    expect(api.chapters).toHaveBeenCalledWith(RUN_A);
    expect(creates()).toHaveLength(1);
  });

  test("a chapters request that answers run_not_ready goes back to polling", async () => {
    vi.useFakeTimers();
    api.chapters.mockRejectedValueOnce(
      httpError(409, {
        error: "run_not_ready",
        run: makeRun({ status: "generating" }),
      }),
    );
    renderApp(PAGE);
    await flush();
    expect(screen.getByText("Generating chapters…")).toBeInTheDocument();
    api.poll.mockResolvedValueOnce(makeRun());
    await advance(3_000);
    expect(screen.getByText("What this PR does")).toBeInTheDocument();
  });
});

describe("ready page", () => {
  test("marks a merged PR as merged", async () => {
    api.latest.mockResolvedValue(latest(makeRun(), { state: "merged" }));
    await renderReady();
    const header = screen.getByRole("region", { name: "Pull request" });
    expect(within(header).getByText("Merged")).toHaveClass("pr-state--merged");
    expect(header).toHaveClass("pr-header--merged");
  });

  test("marks a PR closed without merging as closed", async () => {
    api.latest.mockResolvedValue(latest(makeRun(), { state: "closed" }));
    await renderReady();
    const header = screen.getByRole("region", { name: "Pull request" });
    expect(within(header).getByText("Closed")).toHaveClass("pr-state--closed");
  });

  test("shows no state mark on an open PR", async () => {
    await renderReady();
    const header = screen.getByRole("region", { name: "Pull request" });
    expect(within(header).queryByText(/^(Merged|Closed)$/)).toBeNull();
  });

  test("renders the header, summary, ordered chapters, split diffs with owner commits, and the excluded section", async () => {
    await renderReady();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Fix flaky tests by cutting slow git setup work",
      }),
    ).toBeInTheDocument();
    const header = screen.getByRole("region", { name: "Pull request" });
    expect(header).toHaveTextContent(
      "main ← brian-keane/chapters-flaky-test-fix · 2 commits · generated for ef9d1d7",
    );
    const link = within(header).getByRole("link", {
      name: "PR #123: Fix flaky tests by cutting slow git setup work",
    });
    expect(link).toHaveAttribute(
      "href",
      "https://github.com/playola-radio/playola/pull/123",
    );

    const crumbs = screen.getByRole("banner");
    expect(
      within(crumbs).getByRole("link", { name: "Software Factory" }),
    ).toHaveAttribute("href", "/factory");
    expect(
      within(crumbs).getByRole("link", { name: "Factory" }),
    ).toHaveAttribute("href", "/factory");
    expect(crumbs).toHaveTextContent("PR reviewer");
    expect(crumbs).toHaveTextContent("playola-radio/playola #123");

    expect(screen.getByText(fixtureDocument().summary)).toBeInTheDocument();
    expect(
      screen.getByText("Written from 2 commits and the diff"),
    ).toBeInTheDocument();

    const headings = screen
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent);
    expect(headings).toEqual([`${CH1}▾`, `${CH2}▸`]);
    expect(
      screen.getByText("src/setup.ts · +2 −1 · commit 1111111"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "The setup timeout goes from 5 to 30 seconds so a cold clone can finish.",
      ),
    ).toBeInTheDocument();

    // Split diff: the old line on the left, the new on the right, with numbers.
    const added = screen
      .getAllByText("export const TIMEOUT_MS = 30000;")[0]
      .closest(".diff__cell")!;
    expect(added).toHaveClass("diff__cell--add", "diff__cell--this");
    const row = added.closest(".diff__row")!;
    expect(row.querySelector(".diff__cell--del")).toHaveTextContent(
      "2−export const TIMEOUT_MS = 5000;",
    );

    const rail = screen.getByRole("complementary", { name: "Chapters" });
    expect(rail).toHaveTextContent("0 of 2 reviewed");
    expect(within(rail).getByText(CH1).closest("button")).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(rail).toHaveTextContent("1 file · +2 −1");
    const excluded = within(rail).getByRole("region", {
      name: "Not in a chapter",
    });
    expect(excluded).toHaveTextContent("package-lock.json");
    expect(excluded).toHaveTextContent("Generated lockfile change");
  });

  test("clicking an excluded change shows its plain diff", async () => {
    await renderReady();
    fireEvent.click(
      screen.getByRole("button", { name: "Generated lockfile change" }),
    );
    const panel = screen.getByRole("region", {
      name: "Change not in a chapter",
    });
    expect(panel).toHaveTextContent(
      "Not in a chapter: Generated lockfile change",
    );
    expect(
      within(panel)
        .getByText('"version": "1.0.1",', { exact: false })
        .closest(".diff__cell"),
    ).toHaveAttribute("data-role", "this");
    fireEvent.click(within(panel).getByRole("button", { name: "Close" }));
    expect(
      screen.queryByRole("region", { name: "Change not in a chapter" }),
    ).toBeNull();
  });

  test("two excluded runs in one file are told apart by their lines", async () => {
    const doc = fixtureDocument();
    doc.runs.push({
      id: "run-lockfile-2",
      path: "package-lock.json",
      commitSha: "2".repeat(40),
      added: 2,
      removed: 0,
      newRange: [8, 9],
    });
    doc.excluded.push({
      runId: "run-lockfile-2",
      reason: "Generated lockfile change",
    });
    api.chapters.mockResolvedValue(chaptersOf(makeRun(), doc));
    await renderReady();
    expect(
      screen.getByRole("button", {
        name: "Generated lockfile change (line 2)",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Generated lockfile change (lines 8–9)",
      }),
    ).toBeInTheDocument();
  });

  test("an excluded binary file says it has no line changes to show", async () => {
    const doc = fixtureDocument();
    doc.files.push({
      path: "logo.png",
      status: "modified",
      binary: true,
      hunks: [],
    });
    doc.runs.push({
      id: "run-logo",
      path: "logo.png",
      commitSha: "2".repeat(40),
      added: 0,
      removed: 0,
    });
    doc.excluded.push({ runId: "run-logo", reason: "Binary asset" });
    api.chapters.mockResolvedValue(chaptersOf(makeRun(), doc));
    await renderReady();
    fireEvent.click(screen.getByRole("button", { name: "Binary asset" }));
    expect(
      screen.getByRole("region", { name: "Change not in a chapter" }),
    ).toHaveTextContent("Binary file — no line changes to show.");
  });

  test("with nothing excluded, the rail says every change is in a chapter", async () => {
    api.chapters.mockResolvedValue(
      chaptersOf(makeRun(), { ...fixtureDocument(), excluded: [] }),
    );
    await renderReady();
    expect(
      screen.getByText("Every change is in a chapter."),
    ).toBeInTheDocument();
  });
});

/* ---------------- Reviewed marks ---------------- */

describe("reviewed", () => {
  test("toggling calls PUT then DELETE with the chapter key and updates the count", async () => {
    await renderReady();
    fireEvent.click(reviewedButton(CH1));
    expect(reviewedButton(CH1)).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("1 of 2 reviewed")).toBeInTheDocument();
    await act(async () => {});
    expect(api.mark).toHaveBeenCalledWith(RUN_A, "setup-timeouts");

    fireEvent.click(reviewedButton(CH1));
    await act(async () => {});
    expect(api.unmark).toHaveBeenCalledWith(RUN_A, "setup-timeouts");
    expect(screen.getByText("0 of 2 reviewed")).toBeInTheDocument();
    expect(reviewedButton(CH1)).toHaveAttribute("aria-pressed", "false");
  });

  test("the flip shows before the server answers", async () => {
    api.mark.mockReturnValue(new Promise(() => {}));
    await renderReady();
    fireEvent.click(reviewedButton(CH2));
    expect(reviewedButton(CH2)).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("1 of 2 reviewed")).toBeInTheDocument();
  });

  test("a quick undo waits for the mark's save, so the saves land in click order", async () => {
    let finishMark = () => {};
    api.mark.mockReturnValue(new Promise<void>((r) => (finishMark = r)));
    await renderReady();
    fireEvent.click(reviewedButton(CH1));
    fireEvent.click(reviewedButton(CH1));
    await act(async () => {});
    expect(api.unmark).not.toHaveBeenCalled();
    await act(async () => finishMark());
    expect(api.unmark).toHaveBeenCalledWith(RUN_A, "setup-timeouts");
    expect(reviewedButton(CH1)).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("0 of 2 reviewed")).toBeInTheDocument();
  });

  test("a failed save with newer clicks queued behind it leaves the newest click standing", async () => {
    let failMark: (e: unknown) => void = () => {};
    api.mark
      .mockReturnValueOnce(new Promise<void>((_r, j) => (failMark = j)))
      .mockResolvedValue(undefined);
    await renderReady();
    fireEvent.click(reviewedButton(CH1));
    fireEvent.click(reviewedButton(CH1));
    fireEvent.click(reviewedButton(CH1));
    await act(async () => failMark(networkError()));
    await act(async () => {});
    expect(api.unmark).toHaveBeenCalledWith(RUN_A, "setup-timeouts");
    expect(api.mark).toHaveBeenCalledTimes(2);
    expect(reviewedButton(CH1)).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("1 of 2 reviewed")).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't save your Reviewed mark/)).toBeNull();
  });

  test("marks come from the chapters response on load", async () => {
    api.chapters.mockResolvedValue(
      chaptersOf(makeRun(), fixtureDocument(), ["retry-logic"]),
    );
    await renderReady();
    expect(reviewedButton(CH2)).toHaveAttribute("aria-pressed", "true");
    expect(reviewedButton(CH1)).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("1 of 2 reviewed")).toBeInTheDocument();
  });

  test.each([
    ["a network error", () => networkError()],
    ["a 5xx", () => httpError(500, { error: "internal_error" })],
  ])(
    "a PUT that fails with %s reverts the toggle and count and shows a dismissible note",
    async (_label, error) => {
      api.mark.mockRejectedValue(error());
      await renderReady();
      fireEvent.click(reviewedButton(CH1));
      await act(async () => {});
      expect(reviewedButton(CH1)).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByText("0 of 2 reviewed")).toBeInTheDocument();
      expect(
        screen.getByText("Couldn't save your Reviewed mark. Please try again."),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
      expect(screen.queryByText(/Couldn't save your Reviewed mark/)).toBeNull();
    },
  );

  test("a failed DELETE restores the mark and the count", async () => {
    api.chapters.mockResolvedValue(
      chaptersOf(makeRun(), fixtureDocument(), ["setup-timeouts"]),
    );
    api.unmark.mockRejectedValue(httpError(503, { error: "unavailable" }));
    await renderReady();
    expect(screen.getByText("1 of 2 reviewed")).toBeInTheDocument();
    fireEvent.click(reviewedButton(CH1));
    await act(async () => {});
    expect(reviewedButton(CH1)).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("1 of 2 reviewed")).toBeInTheDocument();
    expect(
      screen.getByText("Couldn't save your Reviewed mark. Please try again."),
    ).toBeInTheDocument();
  });

  test("marking a chapter reviewed collapses it and opens the next unreviewed chapter", async () => {
    await renderReady();
    expect(chapterToggle(CH1)).toHaveAttribute("aria-expanded", "true");
    expect(chapterToggle(CH2)).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(reviewedButton(CH1));
    expect(chapterToggle(CH1)).toHaveAttribute("aria-expanded", "false");
    expect(chapterToggle(CH2)).toHaveAttribute("aria-expanded", "true");
    expect(
      within(screen.getByRole("complementary", { name: "Chapters" }))
        .getByText(CH2)
        .closest("button"),
    ).toHaveAttribute("aria-current", "true");
    await act(async () => {});
  });
});

/* ---------------- Failed run ---------------- */

test("a failed run shows the failure with collapsed detail, and Retry calls the retry endpoint", async () => {
  vi.useFakeTimers();
  const failed = makeRun({
    status: "failed",
    failure: "Generation failed while writing chapter 3",
    failureDetail: "Error: 529 overloaded",
  });
  api.latest.mockResolvedValue(latest(failed));
  api.retry.mockResolvedValue(makeRun({ status: "queued" }));
  renderApp(PAGE);
  await flush();
  expect(
    screen.getByText("Generation failed while writing chapter 3"),
  ).toBeInTheDocument();
  const details = screen.getByText("Error: 529 overloaded").closest("details")!;
  expect(details).not.toHaveAttribute("open");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await flush();
  expect(api.retry).toHaveBeenCalledWith(RUN_A);
  expect(creates()).toHaveLength(0);
  expect(
    screen.getByText("Waiting to start generating chapters…"),
  ).toBeInTheDocument();
  api.poll.mockResolvedValueOnce(makeRun());
  await advance(3_000);
  expect(screen.getByText("What this PR does")).toBeInTheDocument();
});

test("Retry on a run someone else already retried follows the run's current state", async () => {
  vi.useFakeTimers();
  api.latest.mockResolvedValue(
    latest(makeRun({ status: "failed", failure: "Generation failed" })),
  );
  api.retry.mockRejectedValue(httpError(409, { error: "run_not_failed" }));
  api.poll.mockResolvedValue(makeRun());
  renderApp(PAGE);
  await flush();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await flush();
  expect(api.poll).toHaveBeenCalledWith(RUN_A);
  expect(screen.getByText("What this PR does")).toBeInTheDocument();
});

/* ---------------- Freshness ---------------- */

describe("superseded revision", () => {
  test.each([
    ["head", { currentHeadSha: HEAD_B }],
    ["merge base", { currentBaseSha: BASE_B }],
  ])("a different %s shows the banner without any POST", async (_label, pr) => {
    api.latest.mockResolvedValue(latest(makeRun(), pr));
    await renderReady();
    expect(
      screen.getByText(/These chapters were generated for/),
    ).toHaveTextContent(
      "These chapters were generated for ef9d1d7; the PR has changed.",
    );
    expect(
      screen.getByRole("button", { name: "Generate for latest" }),
    ).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  test("Generate for latest posts a new run and follows it", async () => {
    api.latest.mockResolvedValue(latest(makeRun(), { currentHeadSha: HEAD_B }));
    api.create.mockResolvedValue(
      makeRun({
        id: RUN_B,
        headSha: HEAD_B,
        status: "queued",
        createdAt: "2026-11-23T10:00:00.000Z",
      }),
    );
    await renderReady();
    fireEvent.click(
      screen.getByRole("button", { name: "Generate for latest" }),
    );
    await act(async () => {});
    expect(creates()).toHaveLength(1);
    expect(
      screen.getByText("Waiting to start generating chapters…"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Generate for latest" }),
    ).toBeNull();
  });

  test("an outdated newer run does not hide Generate for latest", async () => {
    const outdated = makeRun({
      id: RUN_B,
      headSha: HEAD_B,
      status: "generating",
      createdAt: "2026-11-23T10:00:00.000Z",
    });
    api.latest.mockResolvedValue(
      latest(makeRun(), { currentHeadSha: "c".repeat(40) }, outdated),
    );
    await renderReady();
    expect(
      screen.getByRole("button", { name: "Generate for latest" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View latest" })).toBeNull();
  });
});

describe("view latest", () => {
  const runB = (overrides: Partial<Run> = {}) =>
    makeRun({
      id: RUN_B,
      headSha: HEAD_B,
      status: "generating",
      progress: { stage: "outline" },
      createdAt: "2026-11-23T10:00:00.000Z",
      ...overrides,
    });
  const docB = (): ChaptersDocument => ({
    ...fixtureDocument(),
    headSha: HEAD_B,
    summary: "Run B's summary of the newer revision.",
  });

  test("a focus lookup with a newer generating run keeps A on screen and offers View latest, which polls B by id", async () => {
    vi.useFakeTimers();
    renderApp(PAGE);
    await flush();
    expect(screen.getByText(fixtureDocument().summary)).toBeInTheDocument();

    api.latest.mockResolvedValue(
      latest(makeRun(), { currentHeadSha: HEAD_B }, runB()),
    );
    await focusWindow();
    await flush();
    expect(screen.getByText(fixtureDocument().summary)).toBeInTheDocument();
    expect(
      screen.getByText("Chapters for the latest revision are generating."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Generate for latest" }),
    ).toBeNull();

    api.poll.mockResolvedValue(runB());
    fireEvent.click(screen.getByRole("button", { name: "View latest" }));
    await flush();
    expect(api.poll).toHaveBeenCalledWith(RUN_B);
    expect(screen.queryByText(fixtureDocument().summary)).toBeNull();
    expect(screen.getByText("Outlining").closest("li")).toHaveAttribute(
      "aria-current",
      "step",
    );
    expect(post).not.toHaveBeenCalled();

    // A later focus lookup naming B as the newer run offers nothing backward.
    await focusWindow();
    await flush();
    expect(screen.queryByRole("button", { name: "View latest" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Generate for latest" }),
    ).toBeNull();
    expect(screen.getByText("Outlining").closest("li")).toHaveAttribute(
      "aria-current",
      "step",
    );
    expect(api.chapters).not.toHaveBeenCalledWith(RUN_B);
  });

  test("a lookup returning a ready B as its run keeps A, and switches only on View latest with no POST", async () => {
    await renderReady();
    api.latest.mockResolvedValue(
      latest(runB({ status: "ready", progress: null }), {
        currentHeadSha: HEAD_B,
      }),
    );
    await focusWindow();
    expect(
      await screen.findByText("Chapters for the latest revision are ready."),
    ).toBeInTheDocument();
    expect(screen.getByText(fixtureDocument().summary)).toBeInTheDocument();

    api.poll.mockResolvedValue(runB({ status: "ready", progress: null }));
    api.chapters.mockImplementation(async (runId) =>
      runId === RUN_B
        ? chaptersOf(runB({ status: "ready", progress: null }), docB())
        : chaptersOf(makeRun()),
    );
    fireEvent.click(screen.getByRole("button", { name: "View latest" }));
    expect(
      await screen.findByText("Run B's summary of the newer revision."),
    ).toBeInTheDocument();
    expect(screen.queryByText(fixtureDocument().summary)).toBeNull();
    expect(screen.getByText(/generated for/)).toHaveTextContent(
      "generated for aa11bb2",
    );
    expect(post).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "View latest" })).toBeNull();
  });

  test("switching from A to B renders B's markdown text, fetched by B's run id", async () => {
    // Both runs change README.md; chapter 2 (the README step) is open.
    api.chapters.mockImplementation(async (runId) =>
      runId === RUN_B
        ? chaptersOf(runB({ status: "ready", progress: null }), docB(), [
            "setup-timeouts",
          ])
        : chaptersOf(makeRun(), fixtureDocument(), ["setup-timeouts"]),
    );
    api.file.mockImplementation(async (runId, path) => ({
      path,
      text:
        runId === RUN_B
          ? README_TEXT.replace("Flaky calls", "B's flaky calls")
          : README_TEXT,
    }));
    const { container } = await renderReady();
    await screen.findByText(/Flaky calls retry up to/);
    expect(api.file).toHaveBeenCalledWith(RUN_A, "README.md");

    api.latest.mockResolvedValue(
      latest(runB({ status: "ready", progress: null }), {
        currentHeadSha: HEAD_B,
      }),
    );
    await focusWindow();
    api.poll.mockResolvedValue(runB({ status: "ready", progress: null }));
    fireEvent.click(await screen.findByRole("button", { name: "View latest" }));
    await screen.findByText("Run B's summary of the newer revision.");
    await screen.findByText(/B's flaky calls retry up to/);
    expect(api.file).toHaveBeenCalledWith(RUN_B, "README.md");
    expect(container.querySelector(".md-view")).not.toHaveTextContent(
      /^Flaky calls/,
    );
  });
});

/* ---------------- Messages and errors ---------------- */

describe("messages", () => {
  test("an empty diff renders its message and starts nothing", async () => {
    api.latest.mockResolvedValue(latest(null));
    api.create.mockRejectedValue(httpError(422, { error: "empty_diff" }));
    renderApp(PAGE);
    fireEvent.click(
      await screen.findByRole("button", { name: "Generate chapters" }),
    );
    expect(await screen.findByText("Nothing to narrate.")).toBeInTheDocument();
    expect(
      screen.getByText(/no changes between its merge base and its head/),
    ).toBeInTheDocument();
  });

  test("an unknown PR renders the lookup failure", async () => {
    api.latest.mockRejectedValue(httpError(404, { error: "pr_not_found" }));
    renderApp(PAGE);
    expect(
      await screen.findByText("Couldn't find that pull request."),
    ).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  test("an initial 503 renders the unavailable card, and Try again re-reads without any POST", async () => {
    api.latest.mockRejectedValue(
      httpError(503, { error: "pr_reviewer_unavailable" }),
    );
    renderApp(PAGE);
    expect(
      await screen.findByText(
        "The PR reviewer isn't available on this server.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("The PR reviewer isn't available on this server.");
    expect(lookups()).toHaveLength(2);
    expect(post).not.toHaveBeenCalled();
  });

  test("a failed first lookup, then a Try again with no run, waits for Generate chapters", async () => {
    api.latest.mockRejectedValueOnce(networkError());
    renderApp(PAGE);
    expect(await screen.findByText("The request failed.")).toBeInTheDocument();
    expect(
      screen.getByText("Network Error").closest("details"),
    ).not.toHaveAttribute("open");

    api.latest.mockResolvedValue(latest(null));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    const button = await screen.findByRole("button", {
      name: "Generate chapters",
    });
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Fix flaky tests by cutting slow git setup work",
      }),
    ).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();

    api.create.mockResolvedValue(makeRun({ status: "queued" }));
    fireEvent.click(button);
    expect(
      await screen.findByText("Waiting to start generating chapters…"),
    ).toBeInTheDocument();
    expect(creates()).toHaveLength(1);
  });

  test("a failed freshness lookup keeps the chapters and shows a dismissible note", async () => {
    await renderReady();
    api.latest.mockRejectedValue(networkError());
    await focusWindow();
    expect(
      await screen.findByText("Couldn't check the PR for new commits."),
    ).toBeInTheDocument();
    expect(screen.getByText(fixtureDocument().summary)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(
      screen.queryByText("Couldn't check the PR for new commits."),
    ).toBeNull();
  });

  test("a failed poll keeps the progress on screen with a note and keeps polling", async () => {
    vi.useFakeTimers();
    api.latest.mockResolvedValue(
      latest(makeRun({ status: "generating", progress: { stage: "fetch" } })),
    );
    renderApp(PAGE);
    await flush();
    api.poll.mockRejectedValueOnce(networkError());
    await advance(3_000);
    expect(
      screen.getByText("Couldn't check on generation. Still trying."),
    ).toBeInTheDocument();
    expect(screen.getByText("Fetching the repo")).toBeInTheDocument();
    api.poll.mockResolvedValueOnce(makeRun());
    await advance(3_000);
    expect(screen.getByText("What this PR does")).toBeInTheDocument();
  });

  test("a 401 signs out back to the landing page", async () => {
    api.latest.mockRejectedValue(httpError(401, { error: "unauthorized" }));
    renderApp(PAGE);
    expect(
      await screen.findByRole("button", { name: /sign in with google/i }),
    ).toBeInTheDocument();
    expect(window.location.search).toContain("redirectTo=%2Fpr-reviewer");
  });

  test("the first fetch shows Loading…", () => {
    api.latest.mockReturnValue(new Promise(() => {}));
    renderApp(PAGE);
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
  });
});

/* ---------------- Renderer ---------------- */

describe("chapter diffs", () => {
  beforeEach(() => {
    api.chapters.mockResolvedValue(chaptersOf(makeRun(), mixedDocument()));
  });

  const cellOf = (text: string) =>
    screen.getByText(text).closest(".diff__cell")!;

  test("lines from other chapters carry their chapter's tag, and roles are marked", async () => {
    await renderReady();
    // Chapter 1 is open: its own line, a later chapter's line, and the excluded run.
    expect(cellOf("const b = 2;")).toHaveAttribute("data-role", "this");
    expect(cellOf("const c = 3;")).toHaveAttribute("data-role", "later");
    expect(cellOf("const c = 3;")).toHaveTextContent("ch 2");
    expect(cellOf('const v = "2";')).toHaveAttribute("data-role", "excluded");
    expect(cellOf('const v = "2";')).toHaveTextContent("not in a chapter");

    fireEvent.click(chapterToggle("Add c and late"));
    const chapter2 = screen.getByRole("listitem", { name: /Add c and late/ });
    const earlier = within(chapter2)
      .getByText("const b = 2;")
      .closest(".diff__cell")!;
    expect(earlier).toHaveAttribute("data-role", "earlier");
    expect(earlier.querySelector(".diff__tag")).toBeNull();
  });

  test("lines outside the step's ±3 window collapse to a bar that expands on click", async () => {
    await renderReady();
    expect(screen.queryByText("export const late = true;")).toBeNull();
    const bar = screen.getByRole("button", {
      name: "▸ 22 lines · 1 from ch 2",
    });
    fireEvent.click(bar);
    expect(screen.getByText("export const late = true;")).toBeInTheDocument();
    expect(document.activeElement).toHaveClass("diff__row");
    expect(document.activeElement).toHaveTextContent("filler 0");
    expect(cellOf("export const late = true;")).toHaveTextContent("ch 2");
    expect(screen.queryByRole("button", { name: /22 lines/ })).toBeNull();
  });

  test("the file order view badges every changed line with its chapter, or — when excluded", async () => {
    await renderReady();
    fireEvent.click(screen.getByRole("button", { name: "File order" }));
    expect(screen.getByRole("button", { name: "File order" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const badge = (text: string) =>
      cellOf(text).querySelector(".diff__badge")?.textContent;
    expect(badge("const b = 2;")).toBe("1");
    expect(badge("const c = 3;")).toBe("2");
    expect(badge('const v = "1";')).toBe("—");
    expect(badge('const v = "2";')).toBe("—");
    expect(badge("export const late = true;")).toBe("2");
    expect(
      screen
        .getAllByText("filler 3")[0]
        .closest(".diff__cell")!
        .querySelector(".diff__badge"),
    ).toBeNull();
  });
});

describe("markdown blocks", () => {
  /** Chapter 2's README step open, with the given README hunk and file text. */
  function readmeDoc(
    lines: ChaptersDocument["files"][number]["hunks"][number]["lines"],
  ) {
    const doc = fixtureDocument();
    const readme = doc.files.find((f) => f.path === "README.md")!;
    readme.hunks = [{ ...readme.hunks[0], lines }];
    return doc;
  }

  function serve(doc: ChaptersDocument, text: string) {
    api.chapters.mockResolvedValue(
      chaptersOf(makeRun(), doc, ["setup-timeouts"]),
    );
    api.file.mockResolvedValue({ path: "README.md", text });
  }

  test("defaults to Rendered, from the full file text, and toggles to Code", async () => {
    serve(fixtureDocument(), README_TEXT);
    const { container } = await renderReady();
    await screen.findByText(/Flaky calls retry up to/);
    const rendered = screen.getByRole("button", { name: "Rendered" });
    expect(rendered).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Code" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    const view = container.querySelector(".md-view")!;
    expect(view.querySelector("strong")).toHaveTextContent("three");
    expect(view.querySelector("p.md-this")).toHaveTextContent(
      "Run npm test. Flaky calls retry up to three times:",
    );
    // A replaced line is highlighted, with no removal marker.
    expect(view).not.toHaveTextContent(/removed/);
    expect(view).toHaveTextContent("changed in this step");

    fireEvent.click(screen.getByRole("button", { name: "Code" }));
    expect(container.querySelector(".md-view")).toBeNull();
    expect(
      screen.getByText("Run `npm test`.").closest(".diff__cell"),
    ).toHaveClass("diff__cell--del");
  });

  test("a fence opened above the hunk renders as a fence", async () => {
    const text = "# Setup\n\n```sh\nnpm ci\nnpm test\nnpm run lint\n```\n";
    serve(
      readmeDoc([
        { kind: " ", oldNo: 4, newNo: 4, text: "npm ci" },
        { kind: "-", oldNo: 5, text: "npm t", runId: "run-readme" },
        { kind: "+", newNo: 5, text: "npm test", runId: "run-readme" },
        { kind: " ", oldNo: 6, newNo: 6, text: "npm run lint" },
        { kind: " ", oldNo: 7, newNo: 7, text: "```" },
      ]),
      text,
    );
    const { container } = await renderReady();
    const code = await screen.findByText(/npm test/, { selector: "code" });
    expect(code.closest("pre")).not.toBeNull();
    expect(code).toHaveClass("md-this");
    expect(container.querySelector(".md-view")).not.toHaveTextContent("```");
    // The heading above sits behind a bar.
    expect(
      screen.getByRole("button", { name: "▸ 1 block" }),
    ).toBeInTheDocument();
  });

  test("a pure deletion shows one marker with its count where the text was", async () => {
    const text = "## Testing\n\nRun tests.\n";
    serve(
      readmeDoc([
        { kind: " ", oldNo: 1, newNo: 1, text: "## Testing" },
        { kind: " ", oldNo: 2, newNo: 2, text: "" },
        { kind: "-", oldNo: 3, text: "Old paragraph a", runId: "run-readme" },
        { kind: "-", oldNo: 4, text: "Old paragraph b", runId: "run-readme" },
        { kind: "-", oldNo: 5, text: "", runId: "run-readme" },
        { kind: " ", oldNo: 6, newNo: 3, text: "Run tests." },
      ]),
      text,
    );
    const { container } = await renderReady();
    const marker = await screen.findByText("− 3 lines removed");
    expect(marker.nextElementSibling).toHaveTextContent("Run tests.");
    expect(marker.previousElementSibling).toHaveTextContent("Testing");
    expect(container.querySelectorAll(".md-marker")).toHaveLength(1);
    expect(container.querySelector(".md-view")).not.toHaveTextContent(
      "Old paragraph",
    );
  });

  test("falls back to the code diff with a note when the file fetch 404s, and Rendered retries", async () => {
    serve(fixtureDocument(), README_TEXT);
    api.file.mockRejectedValueOnce(
      httpError(404, { error: "file_not_available" }),
    );
    await renderReady();
    expect(
      await screen.findByText(
        "Couldn't render this file: the file isn't available.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Run `npm test`.").closest(".diff__cell"),
    ).toHaveClass("diff__cell--del");
    fireEvent.click(screen.getByRole("button", { name: "Rendered" }));
    await screen.findByText(/Flaky calls retry up to/);
    expect(api.file).toHaveBeenCalledTimes(2);
  });

  test("a 401 on the file fetch signs out back to the landing page", async () => {
    serve(fixtureDocument(), README_TEXT);
    api.file.mockRejectedValue(httpError(401, { error: "unauthorized" }));
    await renderReady();
    expect(
      await screen.findByRole("button", { name: /sign in with google/i }),
    ).toBeInTheDocument();
    expect(window.location.search).toContain("redirectTo=%2Fpr-reviewer");
  });

  test("after a failed fetch, going to Code and back to Rendered fetches again", async () => {
    serve(fixtureDocument(), README_TEXT);
    api.file.mockRejectedValueOnce(networkError());
    await renderReady();
    await screen.findByText("Couldn't render this file: the request failed.");
    fireEvent.click(screen.getByRole("button", { name: "Code" }));
    fireEvent.click(screen.getByRole("button", { name: "Rendered" }));
    await screen.findByText(/Flaky calls retry up to/);
    expect(api.file).toHaveBeenCalledTimes(2);
  });

  test("raw HTML is escaped, javascript: links get no href, and images render as text", async () => {
    const text = README_TEXT.replace(
      "Flaky calls retry up to **three** times:",
      "<script>alert(1)</script> [bad](javascript:alert(1)) ![pixel](https://t.example/p.gif)",
    );
    serve(fixtureDocument(), text);
    const { container } = await renderReady();
    await screen.findByText(/\[image: pixel\]/);
    const view = container.querySelector(".md-view")!;
    expect(view.querySelector("script")).toBeNull();
    expect(view).toHaveTextContent("<script>alert(1)</script>");
    expect(view.querySelector("img")).toBeNull();
    expect(view.querySelector('a[href^="javascript"]')).toBeNull();
    expect(view.querySelectorAll("a[href]")).toHaveLength(0);
  });
});

/* ---------------- Questions (design 004) ---------------- */

const T_ASK = "2026-11-27T17:30:00.000Z";
const T_ANSWER = "2026-11-27T17:30:14.000Z";
const SEEN_KEY = "pr-reviewer-unread:brian@playola.fm";

const userMsg = (id: string, body: string, createdAt = T_ASK) => ({
  id,
  role: "user" as const,
  body,
  lookups: null,
  model: null,
  createdAt,
});

const answerMsg = (
  id: string,
  body: string,
  lookups: Thread["messages"][number]["lookups"] = [],
  createdAt = T_ANSWER,
) => ({
  id,
  role: "assistant" as const,
  body,
  lookups,
  model: "claude-opus-5-5",
  createdAt,
});

function makeThread(overrides: Partial<Thread> = {}): Thread {
  const id = overrides.id ?? "t-1";
  return {
    id,
    runId: RUN_A,
    headSha: HEAD_A,
    anchor: { kind: "general" },
    chapterNumber: null,
    status: "answered",
    activity: null,
    failure: null,
    resolved: false,
    messages: [
      userMsg(`${id}-q`, "Why is the timeout 30 seconds?"),
      answerMsg(`${id}-a`, "Because a **cold clone** is slow."),
    ],
    createdAt: T_ASK,
    updatedAt: T_ANSWER,
    ...overrides,
  };
}

type LinesAnchor = Extract<ThreadAnchor, { kind: "lines" }>;
const linesAnchor = (o: Partial<LinesAnchor> = {}): LinesAnchor => ({
  kind: "lines",
  chapterKey: "setup-timeouts",
  step: 0,
  path: "src/setup.ts",
  side: "new",
  start: 2,
  end: 3,
  ...o,
});

/** The ask endpoint answers with a new queued thread for the question. */
function answerAsksWithQueuedThreads() {
  let n = 0;
  api.ask.mockImplementation(async (_runId, body) => {
    n += 1;
    return makeThread({
      id: `t-new-${n}`,
      anchor: body.anchor,
      chapterNumber: body.anchor.kind === "general" ? null : 1,
      status: "queued",
      messages: [userMsg(`t-new-${n}-q`, body.question)],
      createdAt: new Date(Date.parse(T_ASK) + n * 1000).toISOString(),
    });
  });
}

const rail = () => screen.getByRole("region", { name: /^Questions/ });
const mainArea = () => document.querySelector<HTMLElement>(".prr-main")!;
const lineButton = (name: string, i = 0) =>
  screen.getAllByRole("button", { name })[i];
const threadGroup = (question: string) =>
  screen.getByRole("group", { name: `Thread: ${question}` });
const railRow = (question: string) =>
  within(rail())
    .getAllByRole("button")
    .find((b) => b.textContent?.includes(question))!;
const railBox = () =>
  within(rail()).getByRole("textbox", { name: "Ask anything about this PR…" });
const type = (box: HTMLElement, value: string) =>
  fireEvent.change(box, { target: { value } });
const cmdEnter = (box: HTMLElement) =>
  fireEvent.keyDown(box, { key: "Enter", metaKey: true });

/** Lets queued saves and their follow-on promises settle. */
async function settle() {
  for (let i = 0; i < 10; i += 1) await act(async () => {});
}

/** Renders the ready page with the given threads loaded (real timers). */
async function renderWithThreads(threads: Thread[] = []) {
  api.threads.mockResolvedValue(threads);
  const view = renderApp(PAGE);
  await screen.findByText("What this PR does");
  await within(rail()).findByRole("textbox", {
    name: "Ask anything about this PR…",
  });
  await act(async () => {});
  if (screen.queryByText("Loading your questions…")) {
    await act(async () => {});
  }
  return view;
}

/** Renders with fake timers, for polling. */
async function renderPolling(threads: Thread[] = []) {
  vi.useFakeTimers();
  api.threads.mockResolvedValue(threads);
  const view = renderApp(PAGE);
  await flush();
  await flush();
  await flush();
  return view;
}

describe("asking about lines", () => {
  test("a click and a shift-click open the composer headed with the file, range and side; asking posts the lines anchor", async () => {
    answerAsksWithQueuedThreads();
    await renderWithThreads();
    fireEvent.click(lineButton("New line 2"));
    fireEvent.click(lineButton("New line 3"), { shiftKey: true });
    const composer = screen.getByRole("group", {
      name: "Ask about setup.ts:2–3 · new",
    });
    expect(composer).toHaveTextContent(
      "The model sees chapter 1, its diff and the whole PR, and can open files at either revision.",
    );
    expect(lineButton("New line 2")).toHaveAttribute("aria-pressed", "true");
    const box = within(composer).getByRole("textbox");
    type(box, "Why thirty?");
    fireEvent.click(within(composer).getByRole("button", { name: "Ask" }));
    await act(async () => {});
    expect(api.ask).toHaveBeenCalledWith(RUN_A, {
      anchor: {
        kind: "lines",
        chapterKey: "setup-timeouts",
        step: 0,
        path: "src/setup.ts",
        side: "new",
        start: 2,
        end: 3,
      },
      question: "Why thirty?",
    });
  });

  test("shift-clicking a lower line after typing keeps the draft in the composer", async () => {
    await renderWithThreads();
    fireEvent.click(lineButton("New line 2"));
    type(
      screen.getByRole("textbox", { name: "Ask about these lines…" }),
      "Why thirty?",
    );
    fireEvent.click(lineButton("New line 3"), { shiftKey: true });
    const composer = screen.getByRole("group", {
      name: "Ask about setup.ts:2–3 · new",
    });
    expect(within(composer).getByRole("textbox")).toHaveValue("Why thirty?");
  });

  test("a single old-side line is written once with its side", async () => {
    await renderWithThreads();
    fireEvent.click(lineButton("Old line 2"));
    expect(
      screen.getByRole("group", { name: "Ask about setup.ts:2 · old" }),
    ).toBeInTheDocument();
  });

  test("a rendered provenance line names one-line, empty-file and base reads, and folds reads past three", async () => {
    const lookups = [
      {
        kind: "read" as const,
        path: "a.ts",
        ref: "head" as const,
        start: 10,
        end: 10,
      },
      {
        kind: "read" as const,
        path: "empty.ts",
        ref: "head" as const,
        start: 0,
        end: 0,
      },
      {
        kind: "read" as const,
        path: "b.ts",
        ref: "base" as const,
        start: 1,
        end: 4,
      },
      {
        kind: "read" as const,
        path: "c.ts",
        ref: "head" as const,
        start: 1,
        end: 2,
      },
      { kind: "search" as const, pattern: "x" },
      { kind: "list" as const, path: "" },
    ];
    localStorage.setItem(SEEN_KEY, JSON.stringify({ "t-1": "t-1-a" }));
    await renderWithThreads([
      makeThread({
        messages: [
          userMsg("t-1-q", "Where?"),
          answerMsg("t-1-a", "Here.", lookups),
        ],
      }),
    ]);
    fireEvent.click(railRow("Where?"));
    expect(
      screen.getByText(
        "Checked a.ts:10 · empty.ts · b.ts:1–4 (base) · +1 more · 1 search · 1 folder",
      ),
    ).toBeInTheDocument();
  });

  test("opening a composer on the old side of a row keeps the new side's open thread and its draft", async () => {
    localStorage.setItem(SEEN_KEY, JSON.stringify({ "t-1": "t-1-a" }));
    await renderWithThreads([
      makeThread({
        anchor: linesAnchor({ start: 2, end: 2 }),
        chapterNumber: 1,
      }),
    ]);
    fireEvent.click(railRow("Why is the timeout 30 seconds?"));
    const followUp = within(
      threadGroup("Why is the timeout 30 seconds?"),
    ).getByRole("textbox", { name: "Ask a follow-up…" });
    type(followUp, "And in CI?");
    fireEvent.click(lineButton("Old line 2"));
    expect(
      screen.getByRole("group", { name: "Ask about setup.ts:2 · old" }),
    ).toBeInTheDocument();
    expect(followUp).toBeInTheDocument();
    expect(followUp).toHaveValue("And in CI?");
    fireEvent.keyDown(
      screen.getByRole("textbox", { name: "Ask about these lines…" }),
      { key: "Escape" },
    );
    expect(followUp).toBeInTheDocument();
    expect(followUp).toHaveValue("And in CI?");
  });

  test("a composer left open when its chapter collapses doesn't come back when it's expanded again", async () => {
    await renderWithThreads();
    fireEvent.click(lineButton("New line 2"));
    expect(
      screen.getByRole("textbox", { name: "Ask about these lines…" }),
    ).toBeInTheDocument();
    fireEvent.click(chapterToggle(CH1));
    fireEvent.click(chapterToggle(CH1));
    expect(chapterToggle(CH1)).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.queryByRole("textbox", { name: "Ask about these lines…" }),
    ).toBeNull();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Ask about this chapter" })[0],
    );
    fireEvent.click(screen.getByRole("button", { name: "File order" }));
    fireEvent.click(screen.getByRole("button", { name: "Chapter order" }));
    expect(
      screen.queryByRole("textbox", { name: "Ask about this chapter…" }),
    ).toBeNull();
  });

  test("line numbers in the Not in a chapter diff and in File order are not buttons", async () => {
    await renderWithThreads();
    fireEvent.click(
      screen.getByRole("button", { name: /Generated lockfile change/ }),
    );
    const excluded = screen.getByRole("region", {
      name: "Change not in a chapter",
    });
    expect(
      within(excluded).queryAllByRole("button", { name: /line \d/ }),
    ).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "File order" }));
    expect(
      within(screen.getByRole("list", { name: "Files" })).queryAllByRole(
        "button",
        { name: /line \d/ },
      ),
    ).toHaveLength(0);
  });

  test("after asking, the thread shows Asking… with the activity; the next poll's answer shows the model, time and what it checked, and polling stops", async () => {
    answerAsksWithQueuedThreads();
    await renderPolling();
    fireEvent.click(lineButton("New line 2"));
    type(
      screen.getByRole("textbox", { name: "Ask about these lines…" }),
      "Why?",
    );
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    await flush();
    const asking = makeThread({
      id: "t-new-1",
      anchor: linesAnchor({ start: 2, end: 2 }),
      chapterNumber: 1,
      status: "asking",
      activity: "Reading setup.ts at head",
      messages: [userMsg("t-new-1-q", "Why?")],
    });
    api.threads.mockResolvedValue([asking]);
    await advance(1_500);
    const group = threadGroup("Why?");
    expect(group).toHaveTextContent("Asking… Reading setup.ts at head");
    expect(group).toHaveTextContent(
      "You can leave this page — the answer will be here when you come back.",
    );
    api.threads.mockResolvedValue([
      {
        ...asking,
        status: "answered",
        activity: null,
        messages: [
          userMsg("t-new-1-q", "Why?"),
          answerMsg("t-new-1-a", "Because **clones** are slow.", [
            {
              kind: "read",
              path: "runner.ts",
              ref: "head",
              start: 10,
              end: 48,
            },
            { kind: "search", pattern: "RETRY_DELAY" },
            { kind: "search", pattern: "maxAttempts" },
          ]),
        ],
      },
    ]);
    await advance(1_500);
    expect(within(threadGroup("Why?")).getByText("clones")).toBeInTheDocument();
    expect(threadGroup("Why?")).toHaveTextContent("claude-opus-5-5 · 14s");
    expect(
      within(threadGroup("Why?")).getByText(
        "Checked runner.ts:10–48 · 2 searches",
      ),
    ).toBeInTheDocument();
    const calls = api.threads.mock.calls.length;
    await advance(6_000);
    expect(api.threads.mock.calls.length).toBe(calls);
  });

  test("a failed poll keeps the threads and the next poll updates them; a poll that started before an ask keeps the new thread", async () => {
    const waiting = makeThread({
      status: "asking",
      activity: "Thinking",
      messages: [userMsg("t-1-q", "Still going?")],
    });
    await renderPolling([waiting]);
    expect(railRow("Still going?")).toHaveTextContent("Asking… Thinking");
    api.threads.mockRejectedValueOnce(networkError());
    await advance(1_500);
    expect(railRow("Still going?")).toHaveTextContent("Asking… Thinking");
    // The next poll starts, and an ask is sent while it's in flight.
    let releasePoll: (t: Thread[]) => void = () => {};
    api.threads.mockImplementationOnce(
      () => new Promise((resolve) => (releasePoll = resolve)),
    );
    await advance(1_500);
    answerAsksWithQueuedThreads();
    type(railBox(), "A new one");
    cmdEnter(railBox());
    await flush();
    releasePoll([{ ...waiting, activity: "Later" }]);
    await flush();
    expect(railRow("A new one")).toBeInTheDocument();
    api.threads.mockResolvedValue([
      makeThread({
        id: "t-new-1",
        status: "queued",
        messages: [userMsg("t-new-1-q", "A new one")],
      }),
      {
        ...waiting,
        status: "answered",
        messages: [...waiting.messages, answerMsg("t-1-a", "Yes.")],
      },
    ]);
    await advance(1_500);
    expect(railRow("Still going?")).toHaveTextContent("Answer ready");
    expect(railRow("A new one")).toBeInTheDocument();
  });
});

describe("follow-ups and Ask again", () => {
  test("a follow-up posts to the thread's messages and appends to the same thread", async () => {
    localStorage.setItem(SEEN_KEY, JSON.stringify({ "t-1": "t-1-a" }));
    const thread = makeThread({
      anchor: { kind: "chapter", chapterKey: "setup-timeouts" },
      chapterNumber: 1,
    });
    api.message.mockResolvedValue({
      ...thread,
      status: "queued",
      messages: [...thread.messages, userMsg("t-1-q2", "And on CI?", T_ANSWER)],
    });
    await renderWithThreads([thread]);
    fireEvent.click(railRow("Why is the timeout 30 seconds?"));
    const group = threadGroup("Why is the timeout 30 seconds?");
    type(
      within(group).getByRole("textbox", { name: "Ask a follow-up…" }),
      "And on CI?",
    );
    fireEvent.click(within(group).getByRole("button", { name: "Ask" }));
    await act(async () => {});
    expect(api.message).toHaveBeenCalledWith(RUN_A, "t-1", {
      question: "And on CI?",
    });
    const after = threadGroup("Why is the timeout 30 seconds?");
    expect(after).toHaveTextContent("And on CI?");
    expect(after).toHaveTextContent("Chapter 1 · 3 messages");
    expect(after).toHaveTextContent("Asking…");
  });

  test("a failed thread says Couldn't answer this. with the question back in the box, and Ask again posts it", async () => {
    const failed = makeThread({
      anchor: { kind: "chapter", chapterKey: "setup-timeouts" },
      chapterNumber: 1,
      status: "failed",
      failure: "The model didn't answer in time.",
      messages: [userMsg("t-1-q", "Will it break?")],
    });
    api.message.mockResolvedValue({
      ...failed,
      status: "queued",
      failure: null,
    });
    await renderWithThreads([failed]);
    expect(railRow("Will it break?")).toHaveTextContent("Couldn't answer");
    fireEvent.click(railRow("Will it break?"));
    const group = threadGroup("Will it break?");
    expect(group).toHaveTextContent(
      "Couldn't answer this. The model didn't answer in time.",
    );
    const box = within(group).getByRole("textbox", { name: "Ask again" });
    expect(box).toHaveValue("Will it break?");
    expect(
      within(group).queryByRole("textbox", { name: "Ask a follow-up…" }),
    ).toBeNull();
    expect(within(group).queryByRole("button", { name: "Cancel" })).toBeNull();
    fireEvent.click(within(group).getByRole("button", { name: "Ask again" }));
    await act(async () => {});
    expect(api.message).toHaveBeenCalledWith(RUN_A, "t-1", {
      question: "Will it break?",
    });
  });

  test("a panel thread that goes from asking to failed shows the Ask again box filled with the last question; neither box has Cancel", async () => {
    const asking = makeThread({
      status: "asking",
      activity: "Searching",
      messages: [userMsg("t-1-q", "Anything else?")],
    });
    await renderPolling([asking]);
    fireEvent.click(railRow("Anything else?"));
    const panel = screen.getByRole("complementary", {
      name: "About the whole PR",
    });
    expect(panel).toHaveTextContent(
      "You can follow up once this answer arrives.",
    );
    expect(
      within(panel).getByRole("textbox", { name: "Ask a follow-up…" }),
    ).toBeDisabled();
    expect(within(panel).queryByRole("button", { name: "Cancel" })).toBeNull();
    api.threads.mockResolvedValue([
      {
        ...asking,
        status: "failed",
        activity: null,
        failure: "The model couldn't be reached.",
      },
    ]);
    await advance(1_500);
    expect(
      within(panel).getByRole("textbox", { name: "Ask again" }),
    ).toHaveValue("Anything else?");
    expect(
      within(panel).queryByRole("textbox", { name: "Ask a follow-up…" }),
    ).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  test("an asking inline thread has no follow-up box", async () => {
    await renderWithThreads([
      makeThread({
        anchor: { kind: "chapter", chapterKey: "setup-timeouts" },
        chapterNumber: 1,
        status: "asking",
        messages: [userMsg("t-1-q", "Busy?")],
      }),
    ]);
    fireEvent.click(railRow("Busy?"));
    expect(within(threadGroup("Busy?")).queryByRole("textbox")).toBeNull();
  });
});

describe("asking about a chapter", () => {
  test("Ask about this chapter opens the composer at the card foot and posts a chapter anchor", async () => {
    answerAsksWithQueuedThreads();
    await renderWithThreads();
    fireEvent.click(
      screen.getByRole("button", { name: "Ask about this chapter" }),
    );
    const composer = screen.getByRole("group", { name: "Ask about chapter 1" });
    expect(composer).toHaveTextContent("Esc to cancel");
    expect(composer.closest(".chapter-foot")).not.toBeNull();
    type(within(composer).getByRole("textbox"), "What breaks?");
    fireEvent.click(within(composer).getByRole("button", { name: "Ask" }));
    await act(async () => {});
    expect(api.ask).toHaveBeenCalledWith(RUN_A, {
      anchor: { kind: "chapter", chapterKey: "setup-timeouts" },
      question: "What breaks?",
    });
    expect(threadGroup("What breaks?")).toHaveTextContent("Asking…");
  });

  test("a composer opened while an earlier question is posting stays open with its draft", async () => {
    let finish: (t: Thread) => void = () => {};
    api.ask.mockImplementation(
      () => new Promise<Thread>((resolve) => (finish = resolve)),
    );
    await renderWithThreads();
    fireEvent.click(lineButton("New line 2"));
    type(
      screen.getByRole("textbox", { name: "Ask about these lines…" }),
      "Why?",
    );
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Ask about this chapter" }),
    );
    const composer = screen.getByRole("group", { name: "Ask about chapter 1" });
    type(within(composer).getByRole("textbox"), "And this?");
    await act(async () => {
      finish(
        makeThread({
          id: "t-new-1",
          anchor: linesAnchor({ start: 2, end: 2 }),
          chapterNumber: 1,
          status: "queued",
          messages: [userMsg("t-new-1-q", "Why?")],
        }),
      );
    });
    expect(
      within(
        screen.getByRole("group", { name: "Ask about chapter 1" }),
      ).getByRole("textbox"),
    ).toHaveValue("And this?");
  });

  test("two chapter threads stack oldest first and each collapses to its marker", async () => {
    const anchor = { kind: "chapter" as const, chapterKey: "setup-timeouts" };
    localStorage.setItem(
      SEEN_KEY,
      JSON.stringify({ old: "old-a", new: "new-a" }),
    );
    await renderWithThreads([
      makeThread({
        id: "new",
        anchor,
        chapterNumber: 1,
        createdAt: "2026-11-27T18:00:00.000Z",
        messages: [userMsg("new-q", "Newer one?"), answerMsg("new-a", "Yes.")],
      }),
      makeThread({
        id: "old",
        anchor,
        chapterNumber: 1,
        messages: [userMsg("old-q", "Older one?"), answerMsg("old-a", "Yes.")],
      }),
    ]);
    const markers = within(mainArea())
      .getAllByRole("button", { expanded: false })
      .filter((b) => b.classList.contains("thread-marker"));
    expect(markers.map((m) => m.textContent)).toEqual([
      "💬Older one?Answered▾",
      "💬Newer one?Answered▾",
    ]);
    fireEvent.click(markers[0]);
    expect(threadGroup("Older one?")).toBeInTheDocument();
    fireEvent.click(
      within(threadGroup("Older one?")).getByRole("button", {
        name: "Collapse thread",
      }),
    );
    expect(
      screen.queryByRole("group", { name: "Thread: Older one?" }),
    ).toBeNull();
  });

  test("on a collapsed card, chapter threads are markers with no Ask button; clicking one expands the card and the thread", async () => {
    localStorage.setItem(SEEN_KEY, JSON.stringify({ "t-1": "t-1-a" }));
    await renderWithThreads([
      makeThread({
        anchor: { kind: "chapter", chapterKey: "retry-logic" },
        chapterNumber: 2,
        messages: [
          userMsg("t-1-q", "Why three tries?"),
          answerMsg("t-1-a", "Habit."),
        ],
      }),
    ]);
    const card = document.getElementById("chapter-retry-logic")!;
    expect(
      within(card).queryByRole("button", { name: "Ask about this chapter" }),
    ).toBeNull();
    fireEvent.click(
      within(card).getByRole("button", { name: /Why three tries\?/ }),
    );
    expect(chapterToggle(CH2)).toHaveAttribute("aria-expanded", "true");
    expect(threadGroup("Why three tries?")).toBeInTheDocument();
    expect(
      within(card).getByRole("button", { name: "Ask about this chapter" }),
    ).toBeInTheDocument();
  });
});

describe("the whole-PR panel", () => {
  test("the rail box posts a general anchor and opens the panel; Esc closes it; its row reopens it", async () => {
    answerAsksWithQueuedThreads();
    await renderWithThreads();
    type(railBox(), "Is this safe to deploy?");
    cmdEnter(railBox());
    await act(async () => {});
    expect(api.ask).toHaveBeenCalledWith(RUN_A, {
      anchor: { kind: "general" },
      question: "Is this safe to deploy?",
    });
    const panel = screen.getByRole("complementary", {
      name: "About the whole PR",
    });
    expect(panel).toHaveTextContent("Is this safe to deploy?");
    expect(panel).toHaveTextContent(
      "You can close this panel or leave the page — the answer will be here when you come back.",
    );
    expect(railRow("Is this safe to deploy?")).toHaveAttribute(
      "aria-current",
      "true",
    );
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(
      screen.queryByRole("complementary", { name: "About the whole PR" }),
    ).toBeNull();
    fireEvent.click(railRow("Is this safe to deploy?"));
    expect(
      screen.getByRole("complementary", { name: "About the whole PR" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(
      screen.queryByRole("complementary", { name: "About the whole PR" }),
    ).toBeNull();
  });

  test("opening the panel moves keyboard focus to its Close button", async () => {
    await renderWithThreads([makeThread()]);
    const row = railRow("Why is the timeout 30 seconds?");
    row.focus();
    fireEvent.click(row);
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  });

  test("with the panel open and a composer focused, Esc clears the composer and leaves the panel; a second Esc closes the panel", async () => {
    await renderWithThreads([makeThread()]);
    fireEvent.click(railRow("Why is the timeout 30 seconds?"));
    fireEvent.click(lineButton("New line 2"));
    const box = screen.getByRole("textbox", { name: "Ask about these lines…" });
    box.focus();
    fireEvent.keyDown(box, { key: "Escape" });
    expect(
      screen.queryByRole("textbox", { name: "Ask about these lines…" }),
    ).toBeNull();
    expect(
      screen.getByRole("complementary", { name: "About the whole PR" }),
    ).toBeInTheDocument();
    expect(lineButton("New line 2")).toHaveAttribute("aria-pressed", "false");
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(
      screen.queryByRole("complementary", { name: "About the whole PR" }),
    ).toBeNull();
  });

  test("with focus in the panel's follow-up box holding a draft, Esc closes the panel; its row reopens the same thread", async () => {
    await renderWithThreads([makeThread()]);
    fireEvent.click(railRow("Why is the timeout 30 seconds?"));
    const box = screen.getByRole("textbox", { name: "Ask a follow-up…" });
    type(box, "A draft");
    box.focus();
    fireEvent.keyDown(box, { key: "Escape" });
    expect(
      screen.queryByRole("complementary", { name: "About the whole PR" }),
    ).toBeNull();
    fireEvent.click(railRow("Why is the timeout 30 seconds?"));
    expect(
      screen.getByRole("complementary", { name: "About the whole PR" }),
    ).toHaveTextContent("Why is the timeout 30 seconds?");
  });

  test("with the panel closed, Esc on a line-number button after a shift-click closes the composer and clears the selection", async () => {
    await renderWithThreads();
    fireEvent.click(lineButton("New line 2"));
    fireEvent.click(lineButton("New line 3"), { shiftKey: true });
    const button = lineButton("New line 3");
    button.focus();
    fireEvent.keyDown(button, { key: "Escape" });
    expect(
      screen.queryByRole("group", { name: /Ask about setup.ts/ }),
    ).toBeNull();
    expect(lineButton("New line 2")).toHaveAttribute("aria-pressed", "false");
    expect(lineButton("New line 3")).toHaveAttribute("aria-pressed", "false");
  });

  test("selecting a line in one step, then another step, leaves one composer; Ask about this chapter then clears the line selection", async () => {
    await renderWithThreads();
    fireEvent.click(lineButton("New line 2", 0));
    fireEvent.click(lineButton("New line 4", 1));
    expect(
      screen.getAllByRole("textbox", { name: "Ask about these lines…" }),
    ).toHaveLength(1);
    expect(lineButton("New line 2", 0)).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(lineButton("New line 4", 1)).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(
      screen.getByRole("button", { name: "Ask about this chapter" }),
    );
    expect(
      screen.queryByRole("textbox", { name: "Ask about these lines…" }),
    ).toBeNull();
    expect(lineButton("New line 4", 1)).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(
      screen.getByRole("group", { name: "Ask about chapter 1" }),
    ).toBeInTheDocument();
  });

  test("earlier-revision threads appear only under their fold, tagged with their sha, and open read-only headed with their chapter", async () => {
    await renderWithThreads([
      makeThread({
        id: "old-1",
        runId: RUN_B,
        headSha: HEAD_B,
        anchor: linesAnchor({ path: "server/index.ts", start: 37, end: 38 }),
        chapterNumber: 2,
        messages: [
          userMsg("old-1-q", "Old question?"),
          answerMsg("old-1-a", "Old answer."),
        ],
      }),
      makeThread({
        id: "old-2",
        runId: RUN_B,
        headSha: HEAD_B,
        status: "failed",
        failure: "The model couldn't be reached.",
        messages: [userMsg("old-2-q", "Old failure?")],
      }),
    ]);
    expect(rail()).toHaveTextContent(
      "Questions you ask here, about a chapter, or about selected lines are listed here. Only you can see them.",
    );
    expect(within(rail()).queryByText("Old question?")).toBeNull();
    fireEvent.click(
      within(rail()).getByRole("button", { name: "▸ 2 on earlier revisions" }),
    );
    expect(railRow("Old question?")).toHaveTextContent(
      "index.ts:38 ch 2 at aa11bb2",
    );
    fireEvent.click(railRow("Old question?"));
    const panel = screen.getByRole("complementary", {
      name: "About index.ts:37–38 · chapter 2",
    });
    expect(panel).toHaveTextContent(
      "Chapters for aa11bb2 — an earlier revision of this PR",
    );
    expect(panel).toHaveTextContent(
      "This thread was asked on an earlier revision and is read-only. To follow up, ask again on the current chapters.",
    );
    expect(within(panel).queryByRole("textbox")).toBeNull();
    expect(
      within(panel).queryByRole("button", { name: "Mark resolved" }),
    ).toBeNull();
    expect(within(panel).queryByText("New")).toBeNull();
    fireEvent.click(railRow("Old failure?"));
    const failedPanel = screen.getByRole("complementary", {
      name: "About the whole PR",
    });
    expect(failedPanel).toHaveTextContent(
      "Couldn't answer this. The model couldn't be reached.",
    );
    expect(within(failedPanel).queryByRole("textbox")).toBeNull();
  });
});

describe("rail jumps", () => {
  const readmeThread = () =>
    makeThread({
      anchor: linesAnchor({
        chapterKey: "retry-logic",
        step: 1,
        path: "README.md",
        start: 7,
        end: 7,
      }),
      chapterNumber: 2,
      messages: [
        userMsg("t-1-q", "Is the README right?"),
        answerMsg("t-1-a", "Yes."),
      ],
    });

  test("a lines row while in File order switches to chapter order, expands the chapter and the thread, and shows a markdown block as code", async () => {
    await renderWithThreads([readmeThread()]);
    fireEvent.click(screen.getByRole("button", { name: "File order" }));
    fireEvent.click(railRow("Is the README right?"));
    expect(
      screen.getByRole("button", { name: "Chapter order" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(chapterToggle(CH2)).toHaveAttribute("aria-expanded", "true");
    expect(threadGroup("Is the README right?")).toHaveTextContent(
      "README.md:7 · new · 2 messages",
    );
    expect(screen.getByRole("button", { name: "Code" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("after a jump into a markdown block, Rendered stays Rendered across collapsing the chapter or switching orders, with no scroll; the same row shows it as code again", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    await renderWithThreads([readmeThread()]);
    fireEvent.click(railRow("Is the README right?"));
    expect(scroll).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Rendered" }));
    await screen.findByText(/Flaky calls retry up to/);
    fireEvent.click(chapterToggle(CH2));
    fireEvent.click(chapterToggle(CH2));
    expect(screen.getByRole("button", { name: "Rendered" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "File order" }));
    fireEvent.click(screen.getByRole("button", { name: "Chapter order" }));
    expect(screen.getByRole("button", { name: "Rendered" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(scroll).toHaveBeenCalledTimes(1);
    fireEvent.click(railRow("Is the README right?"));
    expect(screen.getByRole("button", { name: "Code" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(threadGroup("Is the README right?")).toBeInTheDocument();
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  test("with chapter 1 expanded, a row for a thread in a folded region opens the region", async () => {
    api.chapters.mockImplementation(async (runId) =>
      chaptersOf(makeRun({ id: runId }), mixedDocument()),
    );
    await renderWithThreads([
      makeThread({
        anchor: linesAnchor({
          chapterKey: "first",
          path: "src/mixed.ts",
          start: 25,
          end: 25,
        }),
        chapterNumber: 1,
        messages: [userMsg("t-1-q", "Why late?"), answerMsg("t-1-a", "Flag.")],
      }),
    ]);
    expect(chapterToggle("Add b")).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("button", { name: "New line 25" })).toBeNull();
    fireEvent.click(railRow("Why late?"));
    expect(
      screen.getByRole("button", { name: "New line 25" }),
    ).toBeInTheDocument();
    expect(threadGroup("Why late?")).toBeInTheDocument();
  });

  test("a line thread whose file has two hunks appears once, under its own row", async () => {
    const doc = mixedDocument();
    doc.files[0].hunks.push({
      header: "@@ -40,2 +43,3 @@",
      oldStart: 40,
      oldLines: 2,
      newStart: 43,
      newLines: 3,
      lines: [
        { kind: " ", oldNo: 40, newNo: 43, text: "a();" },
        { kind: "+", newNo: 44, text: "b();", runId: "run-c1b" },
        { kind: " ", oldNo: 41, newNo: 45, text: "c();" },
      ],
    });
    doc.runs.push({
      id: "run-c1b",
      path: "src/mixed.ts",
      commitSha: "1".repeat(40),
      added: 1,
      removed: 0,
    });
    doc.chapters[0].runIds.push("run-c1b");
    doc.chapters[0].steps[0].runIds.push("run-c1b");
    api.chapters.mockImplementation(async (runId) =>
      chaptersOf(makeRun({ id: runId }), doc),
    );
    await renderWithThreads([
      makeThread({
        anchor: linesAnchor({
          chapterKey: "first",
          path: "src/mixed.ts",
          start: 44,
          end: 44,
        }),
        chapterNumber: 1,
        messages: [userMsg("t-1-q", "Why b?"), answerMsg("t-1-a", "B.")],
      }),
    ]);
    const markers = within(mainArea()).getAllByText("Why b?");
    expect(markers).toHaveLength(1);
    const slot = markers[0].closest(".diff__slot")!;
    expect(
      within(slot.previousElementSibling as HTMLElement).getByRole("button", {
        name: "New line 44",
      }),
    ).toBeInTheDocument();
  });
});

describe("the questions list", () => {
  test("threads loaded from the server start collapsed (an unread one keeps Answer ready); a thread just asked shows expanded with Asking…", async () => {
    answerAsksWithQueuedThreads();
    await renderWithThreads([
      makeThread({
        anchor: { kind: "chapter", chapterKey: "setup-timeouts" },
        chapterNumber: 1,
      }),
    ]);
    expect(screen.queryByRole("group", { name: /^Thread:/ })).toBeNull();
    expect(railRow("Why is the timeout 30 seconds?")).toHaveTextContent(
      "Answer ready",
    );
    fireEvent.click(lineButton("New line 3"));
    type(
      screen.getByRole("textbox", { name: "Ask about these lines…" }),
      "Shared?",
    );
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    await act(async () => {});
    expect(threadGroup("Shared?")).toHaveTextContent("Asking…");
    expect(railRow("Why is the timeout 30 seconds?")).toHaveTextContent(
      "Answer ready",
    );
  });

  test("rows show each status with their anchor tags, newest first, with the count and unread count", async () => {
    localStorage.setItem(SEEN_KEY, JSON.stringify({ c: "c-a" }));
    await renderWithThreads([
      makeThread({
        id: "a",
        anchor: linesAnchor(),
        chapterNumber: 1,
        messages: [userMsg("a-q", "Unread one?"), answerMsg("a-a", "Yes.")],
      }),
      makeThread({
        id: "b",
        status: "asking",
        activity: "Searching for retry",
        messages: [userMsg("b-q", "Asking one?")],
      }),
      makeThread({
        id: "c",
        anchor: { kind: "chapter", chapterKey: "retry-logic" },
        chapterNumber: 2,
        messages: [userMsg("c-q", "Answered one?"), answerMsg("c-a", "Yes.")],
      }),
      makeThread({
        id: "d",
        status: "failed",
        failure: "x",
        messages: [userMsg("d-q", "Failed one?")],
      }),
      makeThread({
        id: "e",
        resolved: true,
        messages: [userMsg("e-q", "Resolved one?"), answerMsg("e-a", "Yes.")],
      }),
    ]);
    expect(
      screen.getByRole("heading", { name: /^Questions/ }),
    ).toHaveTextContent("Questions 5 · 1 unread");
    const rows = within(
      screen.getByRole("list", { name: "Your questions" }),
    ).getAllByRole("button");
    expect(rows.map((r) => r.textContent)).toEqual([
      "setup.ts:3 ch 1Unread one? Answer ready",
      "GeneralAsking one?Asking… Searching for retry",
      "Chapter 2Answered one?Answered",
      "GeneralFailed one?Couldn't answer",
    ]);
    expect(within(rows[0]).getByText("setup.ts:3")).toBeInTheDocument();
    fireEvent.click(
      within(rail()).getByRole("button", { name: "▸ 1 resolved" }),
    );
    expect(railRow("Resolved one?")).toHaveTextContent("Resolved");
    expect(railRow("Resolved one?").querySelector(".unread-dot")).toBeNull();
  });

  test("New shows on the latest answer while it is first opened; Answer ready clears at once; it is gone after collapsing or reloading", async () => {
    const thread = makeThread({
      anchor: { kind: "chapter", chapterKey: "setup-timeouts" },
      chapterNumber: 1,
      messages: [
        userMsg("t-1-q", "First?"),
        answerMsg("t-1-a", "One."),
        userMsg("t-1-q2", "Second?", T_ANSWER),
        answerMsg("t-1-a2", "Two.", [], "2026-11-27T17:30:30.000Z"),
      ],
    });
    const view = await renderWithThreads([thread]);
    expect(railRow("First?")).toHaveTextContent("Answer ready");
    fireEvent.click(railRow("First?"));
    expect(railRow("First?")).not.toHaveTextContent("Answer ready");
    expect(railRow("First?")).toHaveTextContent("Answered");
    const news = within(threadGroup("First?")).getAllByText("New");
    expect(news).toHaveLength(1);
    expect(news[0].closest(".msg")).toHaveTextContent("Two.");
    expect(JSON.parse(localStorage.getItem(SEEN_KEY)!)).toEqual({
      "t-1": "t-1-a2",
    });
    fireEvent.click(
      within(threadGroup("First?")).getByRole("button", {
        name: "Collapse thread",
      }),
    );
    fireEvent.click(
      within(mainArea()).getByRole("button", { name: /First\?/ }),
    );
    expect(within(threadGroup("First?")).queryByText("New")).toBeNull();
    view.unmount();
    await renderWithThreads([thread]);
    expect(railRow("First?")).not.toHaveTextContent("Answer ready");
    fireEvent.click(railRow("First?"));
    expect(within(threadGroup("First?")).queryByText("New")).toBeNull();
  });

  test("a thread whose follow-up is asking, on a browser with no seen state, is not Answer ready", async () => {
    await renderWithThreads([
      makeThread({
        status: "asking",
        messages: [
          userMsg("t-1-q", "Follow?"),
          answerMsg("t-1-a", "Yes."),
          userMsg("t-1-q2", "And?", T_ANSWER),
        ],
      }),
    ]);
    expect(railRow("Follow?")).not.toHaveTextContent("Answer ready");
    expect(railRow("Follow?")).toHaveTextContent("Asking…");
  });

  test("a question still being answered when the page was left has its answer on return", async () => {
    answerAsksWithQueuedThreads();
    const view = await renderWithThreads();
    type(railBox(), "Come back later?");
    cmdEnter(railBox());
    await act(async () => {});
    expect(railRow("Come back later?")).toHaveTextContent("Asking…");
    view.unmount();
    await renderWithThreads([
      makeThread({
        id: "t-new-1",
        messages: [
          userMsg("t-new-1-q", "Come back later?"),
          answerMsg("t-new-1-a", "Saved answer."),
        ],
      }),
    ]);
    expect(railRow("Come back later?")).toHaveTextContent("Answer ready");
    fireEvent.click(railRow("Come back later?"));
    expect(
      screen.getByRole("complementary", { name: "About the whole PR" }),
    ).toHaveTextContent("Saved answer.");
  });
});

describe("resolving", () => {
  const chapterThread = () =>
    makeThread({
      anchor: { kind: "chapter", chapterKey: "setup-timeouts" },
      chapterNumber: 1,
      messages: [userMsg("t-1-q", "Done?"), answerMsg("t-1-a", "Yes.")],
    });

  test("Mark resolved collapses the thread in place and moves its row under the resolved fold; Reopen brings it back", async () => {
    await renderWithThreads([chapterThread()]);
    fireEvent.click(railRow("Done?"));
    fireEvent.click(
      within(threadGroup("Done?")).getByRole("button", {
        name: "Mark resolved",
      }),
    );
    expect(screen.queryByRole("group", { name: "Thread: Done?" })).toBeNull();
    const marker = within(mainArea()).getByRole("button", { name: /Done\?/ });
    expect(marker).toHaveTextContent("Resolved");
    expect(screen.queryByRole("list", { name: "Your questions" })).toBeNull();
    expect(
      within(rail()).getByRole("button", { name: "▸ 1 resolved" }),
    ).toBeInTheDocument();
    await act(async () => {});
    expect(api.resolve).toHaveBeenCalledWith(RUN_A, "t-1");
    fireEvent.click(marker);
    fireEvent.click(
      within(threadGroup("Done?")).getByRole("button", { name: "Reopen" }),
    );
    await act(async () => {});
    expect(api.reopen).toHaveBeenCalledWith(RUN_A, "t-1");
    expect(
      within(screen.getByRole("list", { name: "Your questions" })).getByText(
        "Done?",
      ),
    ).toBeInTheDocument();
  });

  test("a failed resolve reverts and shows the save-failed note", async () => {
    api.resolve.mockRejectedValue(networkError());
    await renderWithThreads([chapterThread()]);
    fireEvent.click(railRow("Done?"));
    fireEvent.click(
      within(threadGroup("Done?")).getByRole("button", {
        name: "Mark resolved",
      }),
    );
    expect(screen.queryByRole("list", { name: "Your questions" })).toBeNull();
    await act(async () => {});
    expect(
      screen.getByText("Couldn't save your Resolved mark. Please try again."),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("list", { name: "Your questions" })).getByText(
        "Done?",
      ),
    ).toBeInTheDocument();
  });

  test("with no polling, Mark resolved stays resolved after its 204; Resolve then Reopen quickly ends reopened without flicker", async () => {
    let releaseResolve: () => void = () => {};
    api.resolve.mockImplementation(
      () => new Promise<void>((r) => (releaseResolve = r)),
    );
    await renderWithThreads([makeThread()]);
    fireEvent.click(railRow("Why is the timeout 30 seconds?"));
    const panel = screen.getByRole("complementary", {
      name: "About the whole PR",
    });
    fireEvent.click(
      within(panel).getByRole("button", { name: "Mark resolved" }),
    );
    fireEvent.click(within(panel).getByRole("button", { name: "Reopen" }));
    expect(
      within(panel).getByRole("button", { name: "Mark resolved" }),
    ).toBeInTheDocument();
    await settle();
    expect(api.reopen).not.toHaveBeenCalled();
    await act(async () => releaseResolve());
    await settle();
    expect(
      within(panel).getByRole("button", { name: "Mark resolved" }),
    ).toBeInTheDocument();
    expect(api.reopen).toHaveBeenCalledWith(RUN_A, "t-1");
    fireEvent.click(
      within(panel).getByRole("button", { name: "Mark resolved" }),
    );
    api.resolve.mockResolvedValue(undefined);
    await settle();
    expect(
      within(panel).getByRole("button", { name: "Reopen" }),
    ).toBeInTheDocument();
  });

  test("while a resolve is in flight an ask still adds its thread; polls racing an ask or a resolve don't undo either", async () => {
    let releaseResolve: () => void = () => {};
    api.resolve.mockImplementation(
      () => new Promise<void>((r) => (releaseResolve = r)),
    );
    const waiting = makeThread({
      id: "w",
      status: "asking",
      messages: [userMsg("w-q", "Waiting one?")],
    });
    const done = makeThread({
      id: "d",
      messages: [userMsg("d-q", "Done one?"), answerMsg("d-a", "Yes.")],
    });
    await renderPolling([waiting, done]);
    fireEvent.click(railRow("Done one?"));
    fireEvent.click(screen.getByRole("button", { name: "Mark resolved" }));
    // A poll returns (with the old resolved=false) during the resolve.
    await advance(1_500);
    expect(screen.getByRole("button", { name: "Reopen" })).toBeInTheDocument();
    answerAsksWithQueuedThreads();
    type(railBox(), "During resolve?");
    cmdEnter(railBox());
    await flush();
    expect(railRow("During resolve?")).toBeInTheDocument();
    await advance(1_500);
    expect(railRow("During resolve?")).toBeInTheDocument();
    await act(async () => releaseResolve());
    await flush();
    // The ask opened its own thread in the panel; Done one? stays resolved.
    expect(
      within(rail()).getByRole("button", { name: "▸ 1 resolved" }),
    ).toBeInTheDocument();
    expect(railRow("During resolve?")).toBeInTheDocument();
  });

  test("a 401 on a poll signs the reader out", async () => {
    await renderPolling([
      makeThread({ status: "queued", messages: [userMsg("q", "Waiting?")] }),
    ]);
    api.threads.mockRejectedValue(httpError(401, { error: "unauthorized" }));
    await advance(1_500);
    expect(window.location.search).toContain("redirectTo=%2Fpr-reviewer");
  });
});

describe("ask boxes", () => {
  test("in the composer: a 429 keeps the text with the 3-questions note, a 500 with the couldn't-send note; over 4,000 characters disables Ask; Ask is disabled in flight", async () => {
    await renderWithThreads();
    fireEvent.click(
      screen.getByRole("button", { name: "Ask about this chapter" }),
    );
    const box = screen.getByRole("textbox", {
      name: "Ask about this chapter…",
    });
    const askButton = () => screen.getByRole("button", { name: "Ask" });
    expect(askButton()).toBeDisabled();
    type(box, "x".repeat(4_001));
    expect(askButton()).toBeDisabled();
    expect(screen.getByText("4,001 / 4,000")).toBeInTheDocument();
    type(box, "Too many?");
    api.ask.mockRejectedValueOnce(
      httpError(429, { error: "too_many_active_questions" }),
    );
    fireEvent.click(askButton());
    await act(async () => {});
    expect(box).toHaveValue("Too many?");
    expect(
      screen.getByText(
        "You already have 3 questions being answered. Ask this once one of them finishes — your text stays here.",
      ),
    ).toBeInTheDocument();
    api.ask.mockRejectedValueOnce(httpError(500, { error: "boom" }));
    fireEvent.click(askButton());
    await act(async () => {});
    expect(box).toHaveValue("Too many?");
    expect(
      screen.getByText("Couldn't send your question. Please try again."),
    ).toBeInTheDocument();
    api.ask.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.click(askButton());
    expect(askButton()).toBeDisabled();
  });

  test("text typed into the rail box while a question is sending stays once it is sent", async () => {
    let finish: (t: Thread) => void = () => {};
    api.ask.mockImplementation(
      () => new Promise<Thread>((resolve) => (finish = resolve)),
    );
    await renderWithThreads();
    type(railBox(), "Is this safe to deploy?");
    cmdEnter(railBox());
    type(railBox(), "And what about rollback?");
    await act(async () => {
      finish(
        makeThread({
          id: "t-new-1",
          anchor: { kind: "general" },
          chapterNumber: null,
          status: "queued",
          messages: [userMsg("t-new-1-q", "Is this safe to deploy?")],
        }),
      );
    });
    expect(railBox()).toHaveValue("And what about rollback?");
  });

  test("in a follow-up box: a 429 keeps the text with the note", async () => {
    await renderWithThreads([makeThread()]);
    fireEvent.click(railRow("Why is the timeout 30 seconds?"));
    const box = screen.getByRole("textbox", { name: "Ask a follow-up…" });
    type(box, "Again?");
    api.message.mockRejectedValueOnce(
      httpError(429, { error: "too_many_active_questions" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    await act(async () => {});
    expect(box).toHaveValue("Again?");
    expect(
      screen.getByText(/You already have 3 questions being answered/),
    ).toBeInTheDocument();
  });

  test("the rail box has no Ask button; over the limit or in flight ⌘↵ sends nothing; a 429 keeps the text with the note", async () => {
    await renderWithThreads();
    expect(within(rail()).queryByRole("button", { name: "Ask" })).toBeNull();
    expect(rail()).toHaveTextContent("⌘↵ to ask · / to focus");
    type(railBox(), "x".repeat(4_001));
    cmdEnter(railBox());
    expect(api.ask).not.toHaveBeenCalled();
    expect(within(rail()).getByText("4,001 / 4,000")).toBeInTheDocument();
    type(railBox(), "Hello?");
    api.ask.mockReturnValueOnce(new Promise(() => {}));
    cmdEnter(railBox());
    cmdEnter(railBox());
    expect(api.ask).toHaveBeenCalledTimes(1);
  });

  test("a 429 from the rail box keeps the text with the 3-questions note", async () => {
    await renderWithThreads();
    api.ask.mockRejectedValueOnce(
      httpError(429, { error: "too_many_active_questions" }),
    );
    type(railBox(), "Fourth?");
    cmdEnter(railBox());
    await act(async () => {});
    expect(railBox()).toHaveValue("Fourth?");
    expect(
      within(rail()).getByText(/You already have 3 questions being answered/),
    ).toBeInTheDocument();
  });

  test("/ focuses the rail box once threads are ready, but not while typing, with a modifier, or while loading or failed", async () => {
    let releaseThreads: (t: Thread[]) => void = () => {};
    api.threads.mockImplementationOnce(
      () => new Promise((r) => (releaseThreads = r)),
    );
    renderApp(PAGE);
    await screen.findByText("Loading your questions…");
    fireEvent.keyDown(document.body, { key: "/" });
    expect(railBox()).not.toHaveFocus();
    await act(async () => releaseThreads([]));
    fireEvent.keyDown(document.body, { key: "/", metaKey: true });
    expect(railBox()).not.toHaveFocus();
    fireEvent.click(
      screen.getByRole("button", { name: "Ask about this chapter" }),
    );
    const other = screen.getByRole("textbox", {
      name: "Ask about this chapter…",
    });
    other.focus();
    fireEvent.keyDown(other, { key: "/" });
    expect(other).toHaveFocus();
    fireEvent.keyDown(document.body, { key: "/" });
    expect(railBox()).toHaveFocus();
  });
});

describe("loading questions", () => {
  test("a pending load says Loading your questions… with every ask control disabled", async () => {
    api.threads.mockReturnValue(new Promise(() => {}));
    renderApp(PAGE);
    await screen.findByText("Loading your questions…");
    expect(railBox()).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Ask about this chapter" }),
    ).toBeDisabled();
    expect(lineButton("New line 2")).toBeDisabled();
  });

  test.each([500, 503])(
    "a %s says Couldn't load your questions. with asking still disabled and chapters readable; Try again reloads",
    async (code) => {
      api.threads.mockRejectedValueOnce(httpError(code, { error: "x" }));
      renderApp(PAGE);
      await screen.findByText("Couldn't load your questions.");
      expect(screen.getByText("What this PR does")).toBeInTheDocument();
      expect(railBox()).toBeDisabled();
      expect(
        screen.getByRole("button", { name: "Ask about this chapter" }),
      ).toBeDisabled();
      expect(lineButton("New line 2")).toBeDisabled();
      api.threads.mockResolvedValue([makeThread()]);
      fireEvent.click(
        within(rail()).getByRole("button", { name: "Try again" }),
      );
      expect(
        await within(rail()).findByText("Why is the timeout 30 seconds?"),
      ).toBeInTheDocument();
      expect(railBox()).toBeEnabled();
    },
  );
});

describe("questions and revisions", () => {
  const NOTE =
    "Your questions stay with the chapters they were asked about. Chapters for the latest revision start with no questions; these stay readable here.";

  test("a ready superseded run shows the questions note under the superseded banner, and under the newer-run banner", async () => {
    api.latest.mockResolvedValue(latest(makeRun(), { currentHeadSha: HEAD_B }));
    const view = await renderWithThreads();
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    view.unmount();
    const newer = makeRun({
      id: RUN_B,
      headSha: HEAD_B,
      createdAt: "2026-11-23T10:00:00.000Z",
    });
    api.latest.mockResolvedValue(
      latest(makeRun(), { currentHeadSha: HEAD_B }, newer),
    );
    await renderWithThreads();
    expect(
      screen.getByRole("button", { name: "View latest" }),
    ).toBeInTheDocument();
    expect(screen.getByText(NOTE)).toBeInTheDocument();
  });

  test.each([
    [
      "generating",
      makeRun({ status: "generating", progress: { stage: "write" } }),
    ],
    ["failed", makeRun({ status: "failed", failure: "Generation failed" })],
  ])(
    "a %s run, superseded or not, has no questions section, ask button, line button or note",
    async (_l, run) => {
      for (const pr of [{}, { currentHeadSha: HEAD_B }]) {
        api.latest.mockResolvedValue(latest(run, pr));
        const view = renderApp(PAGE);
        await screen.findByRole("heading", { level: 1 });
        expect(screen.queryByRole("region", { name: /^Questions/ })).toBeNull();
        expect(
          screen.queryByRole("button", { name: "Ask about this chapter" }),
        ).toBeNull();
        expect(screen.queryByRole("button", { name: /line \d/ })).toBeNull();
        expect(screen.queryByText(NOTE)).toBeNull();
        view.unmount();
      }
      expect(api.threads).not.toHaveBeenCalled();
    },
  );
});
