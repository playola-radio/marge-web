import { screen } from "@testing-library/react";
import { saveSession } from "./utils/session";
import { renderApp } from "./test/renderApp";
import { expiredToken, makeToken } from "./test/tokens";

vi.mock("@react-oauth/google", () => import("./test/googleOAuthMock"));
vi.mock("./Services/FactoryService", () => ({
  fetchFactorySnapshot: vi.fn().mockResolvedValue({
    catalog: null,
    snapshot: null,
    receivedAt: null,
    serverNow: "2026-11-21T18:43:02.000Z",
  }),
  fetchBuilds: vi.fn().mockResolvedValue({
    inFlight: [],
    ended: [],
    truncated: false,
    snapshotReceivedAt: null,
    serverNow: "2026-11-21T18:43:02.000Z",
  }),
  fetchBuild: vi.fn().mockReturnValue(new Promise(() => {})),
}));

beforeEach(() => localStorage.clear());

const landingShown = () =>
  screen.getByRole("button", { name: /sign in with google/i });
const titleShown = () =>
  screen.getByRole("link", { name: /software factory/i });

test("/ signed out shows the landing page", () => {
  renderApp("/");
  expect(landingShown()).toBeInTheDocument();
});

test("/ signed in redirects to the title screen", () => {
  saveSession(makeToken());
  renderApp("/");
  expect(window.location.pathname).toBe("/home");
  expect(titleShown()).toBeInTheDocument();
});

test("/home signed out shows the landing page with redirectTo in the address", () => {
  renderApp("/home");
  expect(landingShown()).toBeInTheDocument();
  expect(window.location.pathname).toBe("/");
  expect(window.location.search).toBe("?redirectTo=%2Fhome");
});

test("/factory signed in shows the factory overview", async () => {
  saveSession(makeToken());
  renderApp("/factory");
  expect(await screen.findByText("Not connected yet")).toBeInTheDocument();
});

test("/factory/history signed in shows the history", async () => {
  saveSession(makeToken());
  renderApp("/factory/history");
  expect(await screen.findByText("No builds recorded")).toBeInTheDocument();
});

test("/factory/builds/<run> signed in shows the build page", () => {
  saveSession(makeToken());
  renderApp("/factory/builds/5b1f7c52-94c5-4a0e-8d0e-6f2f0a9d7e11");
  expect(screen.getByLabelText("Loading the build")).toBeInTheDocument();
});

test("/factory/builds/<run> signed out goes to sign-in with redirectTo", () => {
  renderApp("/factory/builds/abc");
  expect(landingShown()).toBeInTheDocument();
  expect(window.location.search).toBe("?redirectTo=%2Ffactory%2Fbuilds%2Fabc");
});

test("an expired stored token on /home shows the landing page", () => {
  localStorage.setItem("token", expiredToken());
  renderApp("/home");
  expect(landingShown()).toBeInTheDocument();
});

test("an unknown path shows the landing page when signed out", () => {
  renderApp("/nowhere");
  expect(window.location.pathname).toBe("/");
  expect(landingShown()).toBeInTheDocument();
});

test("an unknown path shows the title screen when signed in", () => {
  saveSession(makeToken());
  renderApp("/nowhere");
  expect(window.location.pathname).toBe("/home");
  expect(titleShown()).toBeInTheDocument();
});

test("/?redirectTo=/ signed in shows the title screen", () => {
  saveSession(makeToken());
  renderApp("/?redirectTo=%2F");
  expect(window.location.pathname).toBe("/home");
  expect(titleShown()).toBeInTheDocument();
});
