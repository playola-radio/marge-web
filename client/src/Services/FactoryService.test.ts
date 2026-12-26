import axios from "axios";
import {
  fetchBuild,
  fetchBuilds,
  fetchFactorySnapshot,
  createRepoCheck,
  fetchRepoCheck,
  fetchRepos,
} from "./FactoryService";
import { saveSession } from "../utils/session";
import { makeToken } from "../test/tokens";

vi.mock("axios", async (importOriginal) => {
  const actual = await importOriginal<typeof import("axios")>();
  return {
    ...actual,
    default: { ...actual.default, get: vi.fn(), post: vi.fn() },
  };
});

const get = vi.mocked(axios.get);
const post = vi.mocked(axios.post);

beforeEach(() => {
  localStorage.clear();
  get.mockReset();
  post.mockReset();
});

test("fetchFactorySnapshot sends the stored token with a 15 s timeout and returns the data", async () => {
  const token = makeToken();
  saveSession(token);
  const data = {
    catalog: null,
    snapshot: null,
    receivedAt: null,
    serverNow: "2026-11-21T18:43:02.000Z",
    answers: { "run-1": { id: "a1" } },
  };
  get.mockResolvedValue({ data });

  await expect(fetchFactorySnapshot()).resolves.toEqual(data);
  expect(get).toHaveBeenCalledWith(
    expect.stringMatching(/\/v1\/factory\/snapshot$/),
    { headers: { Authorization: `Bearer ${token}` }, timeout: 15000 },
  );
});

test("a snapshot from a server without answers gives answers: {}", async () => {
  const data = { catalog: null, snapshot: null, receivedAt: null };
  get.mockResolvedValue({ data });
  await expect(fetchFactorySnapshot()).resolves.toEqual({
    ...data,
    answers: {},
  });
});

test("fetchBuilds asks for the history with the stored token and a 15 s timeout", async () => {
  const token = makeToken();
  saveSession(token);
  const data = {
    inFlight: [],
    ended: [],
    truncated: false,
    snapshotReceivedAt: null,
    serverNow: "2026-11-30T14:30:00.000Z",
  };
  get.mockResolvedValue({ data });

  await expect(fetchBuilds()).resolves.toEqual(data);
  expect(get).toHaveBeenCalledWith(
    `${import.meta.env.VITE_SERVER_BASE_URL}/v1/factory/builds`,
    { headers: { Authorization: `Bearer ${token}` }, timeout: 15000 },
  );
});

test("fetchBuild asks for one build, encoding its id", async () => {
  const token = makeToken();
  saveSession(token);
  const data = { build: {}, events: [], answers: [] };
  get.mockResolvedValue({ data });

  await expect(
    fetchBuild("5b1f7c52-94c5-4a0e-8d0e-6f2f0a9d7e11"),
  ).resolves.toEqual(data);
  expect(get).toHaveBeenCalledWith(
    `${import.meta.env.VITE_SERVER_BASE_URL}/v1/factory/builds/5b1f7c52-94c5-4a0e-8d0e-6f2f0a9d7e11`,
    { headers: { Authorization: `Bearer ${token}` }, timeout: 15000 },
  );

  await fetchBuild("a/b?c#d");
  expect(get).toHaveBeenLastCalledWith(
    `${import.meta.env.VITE_SERVER_BASE_URL}/v1/factory/builds/a%2Fb%3Fc%23d`,
    { headers: { Authorization: `Bearer ${token}` }, timeout: 15000 },
  );
});

test("fetchRepos asks for the repos with the stored token and a 15 s timeout", async () => {
  const token = makeToken();
  saveSession(token);
  const data = {
    requirements: null,
    repos: null,
    recentChecks: [],
    receivedAt: null,
    serverNow: "2026-12-03T18:42:43.000Z",
  };
  get.mockResolvedValue({ data });

  await expect(fetchRepos()).resolves.toEqual(data);
  expect(get).toHaveBeenCalledWith(
    `${import.meta.env.VITE_SERVER_BASE_URL}/v1/factory/repos`,
    { headers: { Authorization: `Bearer ${token}` }, timeout: 15000 },
  );
});

const check = {
  id: "6f1d2c8e-0b7a-4c55-9d1e-2a9b3f4c5d6e",
  repo: "playola-radio/quick-interview-editor",
  greptileInstalled: true,
  sentAt: "2026-12-03T16:41:20.000Z",
  outcome: "checking",
  result: null,
};

test("createRepoCheck posts the address and checkbox with the stored token and returns the check", async () => {
  const token = makeToken();
  saveSession(token);
  post.mockResolvedValue({
    status: 201,
    data: {
      check,
      requirements: [],
      receivedAt: null,
      serverNow: "2026-12-03T16:41:20.000Z",
    },
  });

  await expect(
    createRepoCheck({
      address: "github.com/playola-radio/quick-interview-editor",
      greptileInstalled: true,
    }),
  ).resolves.toEqual(check);
  expect(post).toHaveBeenCalledWith(
    `${import.meta.env.VITE_SERVER_BASE_URL}/v1/factory/repo-checks`,
    {
      address: "github.com/playola-radio/quick-interview-editor",
      greptileInstalled: true,
    },
    { headers: { Authorization: `Bearer ${token}` }, timeout: 15000 },
  );
});

test("fetchRepoCheck asks for one check, encoding its id", async () => {
  const token = makeToken();
  saveSession(token);
  const data = {
    check,
    requirements: null,
    receivedAt: null,
    serverNow: "2026-12-03T16:41:20.000Z",
  };
  get.mockResolvedValue({ data });

  await expect(fetchRepoCheck(check.id)).resolves.toEqual(data);
  expect(get).toHaveBeenCalledWith(
    `${import.meta.env.VITE_SERVER_BASE_URL}/v1/factory/repo-checks/${check.id}`,
    { headers: { Authorization: `Bearer ${token}` }, timeout: 15000 },
  );

  await fetchRepoCheck("a/b?c");
  expect(get).toHaveBeenLastCalledWith(
    `${import.meta.env.VITE_SERVER_BASE_URL}/v1/factory/repo-checks/a%2Fb%3Fc`,
    { headers: { Authorization: `Bearer ${token}` }, timeout: 15000 },
  );
});
