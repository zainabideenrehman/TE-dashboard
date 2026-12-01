import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { activeCliProcesses, beginCliProcess, deploymentDraining } from "../lib/deployment-state";
import { GET } from "../app/api/internal/deployment/route";
import { middleware } from "../middleware";
import { NextRequest } from "next/server";

test("deployment drain blocks new writes, counts writers and exposes only private operational metadata", async () => {
  const before = process.env.TE_DASHBOARD_DEPLOYMENT_LOCK;
  const vercel = process.env.VERCEL;
  const nodeEnv = process.env.NODE_ENV;
  const folder = await mkdtemp(path.join(os.tmpdir(), "te-drain-"));
  try {
    Reflect.deleteProperty(process.env, "VERCEL");
    process.env.TE_DASHBOARD_DEPLOYMENT_LOCK = path.join(folder, "drain");
    assert.equal(deploymentDraining(), false);
    const done = beginCliProcess();
    assert.equal(activeCliProcesses(), 1);
    await writeFile(process.env.TE_DASHBOARD_DEPLOYMENT_LOCK, "synthetic-commit");
    assert.equal(deploymentDraining(), true);
    assert.throws(beginCliProcess, /installing an update/);
    assert.equal(activeCliProcesses(), 1);
    const status = await (await GET()).json();
    assert.deepEqual(Object.keys(status).sort(), ["activeCliProcesses", "activeProposalRuns", "draining", "revision"]);
    assert.equal(status.activeCliProcesses, 1);
    done(); done(); assert.equal(activeCliProcesses(), 0);
    const blocked = middleware(new NextRequest("http://localhost/api/integrations/routines/run", { method: "POST" }));
    assert.equal(blocked.status, 503); assert.equal(blocked.headers.get("retry-after"), "60");
    Object.assign(process.env, { NODE_ENV: "production" });
    assert.equal(middleware(new NextRequest("http://localhost/api/integrations/routines/run", { method: "POST" })).status, 401);
    // MCP owns its own protocol authentication; unauthenticated requests must
    // still reach that guard rather than changing to a maintenance response.
    assert.equal(middleware(new NextRequest("http://localhost/api/mcp", { method: "POST" })).headers.get("x-middleware-next"), "1");
    process.env.VERCEL = "1";
    assert.equal(deploymentDraining(), false);
  } finally {
    if (before === undefined) Reflect.deleteProperty(process.env, "TE_DASHBOARD_DEPLOYMENT_LOCK"); else process.env.TE_DASHBOARD_DEPLOYMENT_LOCK = before;
    if (vercel === undefined) Reflect.deleteProperty(process.env, "VERCEL"); else process.env.VERCEL = vercel;
    if (nodeEnv === undefined) Reflect.deleteProperty(process.env, "NODE_ENV"); else Object.assign(process.env, { NODE_ENV: nodeEnv });
    await rm(folder, { recursive: true, force: true });
  }
});
