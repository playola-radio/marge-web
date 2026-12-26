import { StrictMode } from "react";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { httpError, networkError } from "../test/axios";
import { saveSession } from "../utils/session";
import { makeToken } from "../test/tokens";
import { usePolledLoad } from "./usePolledLoad";

let visibility: DocumentVisibilityState = "visible";

function setVisibility(value: DocumentVisibilityState) {
  visibility = value;
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

beforeAll(() => {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
});

beforeEach(() => {
  visibility = "visible";
  localStorage.clear();
  vi.useFakeTimers();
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

type Props = {
  load: () => Promise<string>;
  keepPolling?: (data: string) => boolean;
};

function Probe({ load, keepPolling }: Props) {
  const { state, retry } = usePolledLoad(load, {
    intervalMs: 30_000,
    keepPolling,
  });
  return (
    <>
      <p>{state.kind === "loaded" ? `loaded ${state.data}` : state.kind}</p>
      <button onClick={retry}>retry</button>
    </>
  );
}

function Landing() {
  const location = useLocation();
  return <p>landing {location.search}</p>;
}

function mount(props: Props, path = "/factory/repos?x=1") {
  const tree = (p: Props) => (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="*" element={<Probe {...p} />} />
      </Routes>
    </MemoryRouter>
  );
  const view = render(tree(props));
  return { ...view, rerenderWith: (p: Props) => view.rerender(tree(p)) };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("loads on mount and every interval while visible, pauses while hidden and reloads when shown", async () => {
  const load = vi.fn().mockResolvedValue("a");
  mount({ load });
  await flush();
  expect(load).toHaveBeenCalledTimes(1);
  expect(screen.getByText("loaded a")).toBeInTheDocument();

  await advance(30_000);
  expect(load).toHaveBeenCalledTimes(2);

  setVisibility("hidden");
  await advance(90_000);
  expect(load).toHaveBeenCalledTimes(2);

  setVisibility("visible");
  await flush();
  expect(load).toHaveBeenCalledTimes(3);
});

test("once keepPolling is false, neither the interval nor becoming visible loads again", async () => {
  const load = vi.fn().mockResolvedValue("done");
  mount({ load, keepPolling: (data) => data !== "done" });
  await flush();
  expect(screen.getByText("loaded done")).toBeInTheDocument();

  await advance(90_000);
  setVisibility("hidden");
  setVisibility("visible");
  await flush();
  expect(load).toHaveBeenCalledTimes(1);
});

test("after a 404 it shows notFound and stops polling", async () => {
  const load = vi.fn().mockRejectedValue(httpError(404, { error: "x" }));
  mount({ load });
  await flush();
  expect(screen.getByText("notFound")).toBeInTheDocument();

  await advance(90_000);
  setVisibility("hidden");
  setVisibility("visible");
  await flush();
  expect(load).toHaveBeenCalledTimes(1);
});

test("a failure other than 401 or 404 replaces what was shown with error", async () => {
  const load = vi
    .fn()
    .mockResolvedValueOnce("a")
    .mockRejectedValueOnce(networkError());
  mount({ load });
  await flush();
  expect(screen.getByText("loaded a")).toBeInTheDocument();
  await advance(30_000);
  expect(screen.getByText("error")).toBeInTheDocument();
});

test("a 401 clears the session and goes to sign-in with the current address and its query", async () => {
  saveSession(makeToken());
  const load = vi.fn().mockRejectedValue(httpError(401, {}));
  mount({ load }, "/factory/repos/playola-radio/playola?tab=1");
  await flush();
  expect(localStorage.length).toBe(0);
  expect(
    screen.getByText(
      `landing ?redirectTo=${encodeURIComponent("/factory/repos/playola-radio/playola?tab=1")}`,
    ),
  ).toBeInTheDocument();
});

test("under StrictMode it loads and shows the answer", async () => {
  const load = vi.fn().mockResolvedValue("strict");
  render(
    <StrictMode>
      <MemoryRouter initialEntries={["/factory/repos"]}>
        <Probe load={load} />
      </MemoryRouter>
    </StrictMode>,
  );
  await flush();
  expect(screen.getByText("loaded strict")).toBeInTheDocument();
});

test("a new load while a request is in flight shows loading, then only the new answer", async () => {
  const first = deferred<string>();
  const oldLoad = vi.fn(() => first.promise);
  const newLoad = vi.fn().mockResolvedValue("new");
  const view = mount({ load: vi.fn().mockResolvedValue("start") });
  await flush();
  view.rerenderWith({ load: oldLoad });
  await flush();
  expect(screen.getByText("loading")).toBeInTheDocument();
  expect(oldLoad).toHaveBeenCalledTimes(1);

  view.rerenderWith({ load: newLoad });
  expect(screen.getByText("loading")).toBeInTheDocument();
  await flush();
  expect(newLoad).toHaveBeenCalledTimes(1);
  expect(screen.getByText("loaded new")).toBeInTheDocument();

  await act(async () => {
    first.resolve("old");
  });
  expect(screen.getByText("loaded new")).toBeInTheDocument();
});

test("a call pending across a hide and show is sent once and its answer shown", async () => {
  const pending = deferred<string>();
  const load = vi
    .fn()
    .mockResolvedValueOnce("a")
    .mockImplementationOnce(() => pending.promise)
    .mockResolvedValue("c");
  mount({ load });
  await flush();
  await advance(30_000);
  expect(load).toHaveBeenCalledTimes(2);

  setVisibility("hidden");
  await advance(5_000);
  setVisibility("visible");
  await flush();
  expect(load).toHaveBeenCalledTimes(2);

  await act(async () => {
    pending.resolve("b");
  });
  expect(screen.getByText("loaded b")).toBeInTheDocument();
});

test("retry loads after notFound and after an error, and polling resumes when keepPolling says so", async () => {
  const load = vi
    .fn()
    .mockRejectedValueOnce(httpError(404, {}))
    .mockRejectedValueOnce(networkError())
    .mockResolvedValue("back");
  mount({ load, keepPolling: () => true });
  await flush();
  expect(screen.getByText("notFound")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "retry" }));
  await flush();
  expect(screen.getByText("error")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "retry" }));
  await flush();
  expect(screen.getByText("loaded back")).toBeInTheDocument();
  expect(load).toHaveBeenCalledTimes(3);

  await advance(30_000);
  expect(load).toHaveBeenCalledTimes(4);
});

test("retry returns a promise that resolves once the reload's state is set", async () => {
  const pending = deferred<string>();
  const load = vi
    .fn()
    .mockResolvedValueOnce("a")
    .mockImplementationOnce(() => pending.promise);
  const { result } = renderHook(
    () => usePolledLoad<string>(load, { intervalMs: 30_000 }),
    { wrapper: MemoryRouter },
  );
  await flush();

  const settled = vi.fn();
  let retried!: Promise<void>;
  act(() => {
    retried = result.current.retry();
    void retried.then(settled);
  });
  await flush();
  expect(settled).not.toHaveBeenCalled();

  await act(async () => {
    pending.resolve("b");
    await retried;
  });
  expect(settled).toHaveBeenCalledTimes(1);
  expect(result.current.state).toEqual({ kind: "loaded", data: "b" });
});
