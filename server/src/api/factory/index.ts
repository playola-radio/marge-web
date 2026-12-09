import express, { Router } from "express";
import type { AppDeps } from "../../app.js";
import { authenticate } from "../middleware/security.js";
import {
  bodyErrors,
  createAnswer,
  createRepoCheck,
  getBuild,
  getRepoCheck,
  listBuilds,
  listRepos,
  requireFactoryToken,
  snapshot,
  sync,
} from "./factory.api.js";

export function factorySyncRouter(deps: AppDeps): Router {
  const router = Router();
  router.post(
    "/",
    requireFactoryToken(deps),
    express.json({ limit: "5mb" }),
    sync(deps),
  );
  router.use(bodyErrors);
  return router;
}

export function factoryRouter(deps: AppDeps): Router {
  const router = Router();
  router.get("/snapshot", authenticate, snapshot(deps));
  router.get("/builds", authenticate, listBuilds(deps));
  router.get("/builds/:runId", authenticate, getBuild(deps));
  router.post("/builds/:runId/answers", authenticate, createAnswer(deps));
  router.get("/repos", authenticate, listRepos(deps));
  router.post("/repo-checks", authenticate, createRepoCheck(deps));
  router.get("/repo-checks/:id", authenticate, getRepoCheck(deps));
  return router;
}
