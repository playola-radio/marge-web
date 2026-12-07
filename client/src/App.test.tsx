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
  fetchRepos: vi.fn().mockResolvedValue({
    requirements: [],
    repos: [],
    recentChecks: [],
    receivedAt: "2026-11-21T18:43:00.000Z",
    serverNow: "2026-11-21T18:43:02.000Z",
  }),
  fetchRepoCheck: vi.fn().mockResolvedValue({
    check: {
      id: "check-1",
      repo: "playola-radio/old-station-app",
      greptileInstalled: false,
      sentAt: "2026-11-21T18:42:50.000Z",
      outcome: "checking",
      result: null,
    },
    requirements: [],
    receivedAt: "2026-11-21T18:43:00.000Z",
    serverNow: "2026-11-21T18:43:02.000Z",
  }),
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

test("/factory/repos signed in shows the repos page", async () => {
  saveSession(makeToken());
  renderApp("/factory/repos");
  expect(await screen.findByText("No factory repos yet")).toBeInTheDocument();
});

test("/factory/repos/<owner>/<name> signed in shows that repo's page", async () => {
  saveSession(makeToken());
  renderApp("/factory/repos/playola-radio/old-station-app");
  expect(await screen.findByText("Not a factory repo")).toBeInTheDocument();
});

test("/factory/repos/add signed in shows the add form, not a repo page", async () => {
  saveSession(makeToken());
  renderApp("/factory/repos/add");
  expect(
    await screen.findByRole("heading", { name: "Add a repo" }),
  ).toBeInTheDocument();
  expect(screen.queryByText("Not a factory repo")).toBeNull();
});

test("/factory/repos/checks/<id> signed in shows that check, not a repo page", async () => {
  saveSession(makeToken());
  renderApp("/factory/repos/checks/check-1");
  expect(
    await screen.findByText("Checking playola-radio/old-station-app…"),
  ).toBeInTheDocument();
  expect(screen.queryByText("Not a factory repo")).toBeNull();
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
