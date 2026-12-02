import { createHmac, randomBytes } from "node:crypto";
import { loopbackCheck } from "./loopback-check.mjs";

// Run inside this app's container. Use a short-lived dashboard session only in
// memory; no password, cookie, Google credential or CLI auth token is printed.
try {
  const base = new URL(process.argv[2] || "http://127.0.0.1:3000");
  if (!['127.0.0.1', 'localhost'].includes(base.hostname)) throw Error("Smoke checks must target loopback.");
  const origin = new URL(process.env.DASHBOARD_ORIGIN);
  const [account] = JSON.parse(process.env.DASHBOARD_USERS_JSON);
  const secret = process.env.DASHBOARD_SESSION_SECRET;
  if (origin.protocol !== "https:" || !account?.hash || !secret || secret.length < 32) throw Error("Runtime authentication is not configured.");
  const sign = value => createHmac("sha256", secret).update(value).digest("base64url");
  const body = Buffer.from(JSON.stringify({ email: account.email, revision: sign(account.hash), exp: Date.now() + 5 * 60_000, nonce: randomBytes(16).toString("hex") })).toString("base64url");
  const cookie = `agency_session=${body}.${sign(body)}`;
  const checks = [];
  async function check(route, expected, authenticated = false, method = "GET", payload) {
    const response = await loopbackCheck(base, route, { method, headers: { host: origin.host, origin: origin.origin, ...(authenticated ? { cookie } : {}), ...(method === "POST" ? { "content-type": "application/json" } : {}) }, ...(method === "POST" ? { body: JSON.stringify(payload || { jsonrpc: "2.0", id: 1, method: "tools/list" }) } : {}) });
    if (response.status !== expected) throw Error(`${route} returned ${response.status}; expected ${expected}.`);
    checks.push({ route, status: response.status, authenticated });
    return response;
  }
  await check("/login", 200);
  await check("/api/dashboard", 401);
  await check("/api/chat/status", 401);
  await check("/api/integrations/routines", 401);
  await check("/api/project-catalog", 401);
  await check("/api/integrations/writing", 401);
  await check("/api/integrations/routines/thread", 401);
  await check("/api/integrations/proposal-context", 401);
  await check("/api/mcp", 401, false, "POST");
  const routines = await (await check("/api/integrations/routines", 200, true)).json();
  const cli = await (await check("/api/chat/status", 200, true)).json();
  await check("/api/chat/conversations", 200, true);
  const writing = await (await check("/api/integrations/writing", 200, true)).json();
  if (writing.config?.schemaVersion !== 1 || !Array.isArray(writing.config.documents) || !writing.config.profiles?.ZAIN || !writing.config.profiles?.HASSAN) throw Error("Writing configuration did not load correctly.");
  if (writing.config.materialPolicy !== "external-catalog" || writing.config.documents.some(doc => doc.sourcePath?.startsWith("_reference/portfolio/"))) throw Error("Retired portfolio material remains active in writing settings.");
  await check("/api/integrations/proposal-context?recordId=synthetic-read-only-smoke&profile=ZAIN", 200, true);
  const savedRoutine = (routines.summaries || []).find(summary => summary.jobs.some(job => job.hasResult));
  if (savedRoutine) {
    const savedJob = savedRoutine.jobs.find(job => job.hasResult);
    const conversation = await (await check(`/api/integrations/routines/thread?${new URLSearchParams({ routine: savedRoutine.routine, jobFile: savedJob.jobFile })}`, 200, true)).json();
    if (!Array.isArray(conversation.thread?.messages) || conversation.thread.messages.some(message => message.input !== undefined)) throw Error("Job conversation read did not retain its private input boundary.");
  }
  const firstStart = performance.now();
  let dashboard = await (await check("/api/dashboard", 200, true)).json();
  const snapshotReadMs = Math.round(performance.now() - firstStart);
  const repeatStart = performance.now();
  const repeat = await (await check("/api/dashboard", 200, true)).json();
  const repeatSnapshotReadMs = Math.round(performance.now() - repeatStart);
  if (JSON.stringify(dashboard.sources) !== JSON.stringify(repeat.sources)) throw Error("A cached snapshot read changed source data or timestamps.");
  if (!dashboard.cache || !repeat.cache) throw Error("Dashboard cache metadata is missing.");
  let forcedRefreshMs;
  if (process.argv.includes("--refresh")) {
    const refreshStart = performance.now();
    dashboard = await (await check("/api/dashboard", 200, true, "POST", { action: "refreshAll", force: true })).json();
    forcedRefreshMs = Math.round(performance.now() - refreshStart);
    if (dashboard.cache?.needsRefresh) throw Error("Forced refresh did not update the snapshot's daily check.");
  }
  const catalog = await (await check("/api/project-catalog", 200, true)).json();
  const sources = dashboard.sources || [];
  const jobs = (routines.summaries || []).flatMap(summary => summary.jobs);
  console.log(JSON.stringify({ checks, mode: dashboard.mode, sources: sources.length, sourceErrors: sources.filter(source => source.error).map(source => ({ sourceId: source.sourceId, error: source.error })), cache: { snapshotReadMs, repeatSnapshotReadMs, forcedRefreshMs, ...dashboard.cache }, attendanceRecords: sources.flatMap(source => source.data?.attendance || []).length, attendanceMonths: [...new Set(sources.flatMap(source => source.data?.attendance || []).map(record => record.date.slice(0, 7)))].sort(), appliedRecords: sources.flatMap(source => source.data?.upwork || []).length, relevantJobs: sources.flatMap(source => source.data?.upworkKnowledge || []).filter(record => record.kind === "relevant-jobs").length, savedDrafts: jobs.filter(job => job.hasResult).length, projectCatalog: { projects: catalog.projects.length, withCaseStudies: catalog.projects.filter(project => project.caseStudyUrls.length || project.technicalCaseStudyUrls.length).length, withDemos: catalog.projects.filter(project => project.demoUrls.length).length }, cli: (cli.statuses || []).map(status => ({ model: status.model, installed: status.installed, loggedIn: status.loggedIn })) }, null, 2));
  if (sources.some(source => source.error)) process.exitCode = 1;
} catch (error) {
  // Never include full response bodies or environment/configuration in errors.
  console.error(error instanceof Error ? error.message : "VPS smoke check failed.");
  process.exitCode = 1;
}
