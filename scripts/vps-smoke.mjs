import { randomUUID } from "node:crypto";
import { dashboardSessionCookie } from "./dashboard-session.mjs";
import { loopbackCheck } from "./loopback-check.mjs";

function publicFields(value, fields, label) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !fields.includes(key))) throw Error(`${label} did not return the expected public fields.`);
}
function publicUser(user) {
  publicFields(user, ["id", "email", "name", "role", "active", "requirePasswordChange", "avatarVersion", "createdAt", "updatedAt", "version"], "Account read");
  if (typeof user.id !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(user.id) || typeof user.email !== "string" || typeof user.name !== "string" || !["admin", "bd", "hr", "social"].includes(user.role) || typeof user.active !== "boolean" || typeof user.requirePasswordChange !== "boolean" || typeof user.createdAt !== "string" || typeof user.updatedAt !== "string" || !Number.isSafeInteger(user.version) || user.version < 1 || (user.avatarVersion !== undefined && (typeof user.avatarVersion !== "string" || !/^[a-f0-9]{32}$/.test(user.avatarVersion)))) throw Error("Account read did not return a valid public profile.");
}

// Run inside this app's container. Use a short-lived dashboard session only in
// memory; no password, cookie, Google credential or CLI auth token is printed.
try {
  const base = new URL(process.argv[2] || "http://127.0.0.1:3000");
  if (!['127.0.0.1', 'localhost'].includes(base.hostname)) throw Error("Smoke checks must target loopback.");
  const origin = new URL(process.env.DASHBOARD_ORIGIN);
  if (origin.protocol !== "https:") throw Error("Runtime HTTPS origin is not configured.");
  const cookie = dashboardSessionCookie();
  const checks = [];
  async function check(route, expected, authenticated = false, method = "GET", payload) {
    const hasBody = !["GET", "HEAD"].includes(method);
    const response = await loopbackCheck(base, route, { method, headers: { host: origin.host, origin: origin.origin, ...(authenticated ? { cookie } : {}), ...(hasBody ? { "content-type": "application/json" } : {}) }, ...(hasBody ? { body: JSON.stringify(payload ?? { jsonrpc: "2.0", id: 1, method: "tools/list" }) } : {}) });
    if (response.status !== expected) throw Error(`${route} returned ${response.status}; expected ${expected}.`);
    checks.push({ route, method, status: response.status, authenticated });
    return response;
  }
  await check("/login", 200);
  await check("/bd/upwork", 307);
  await check("/calendar", 307);
  const calendarRoute = `/api/calendar?${new URLSearchParams({ month: new Date().toISOString().slice(0, 7), timeZone: "UTC" })}`;
  for (const route of ["/api/auth/session", "/api/users", "/api/account", calendarRoute]) await check(route, 401);
  await check("/api/calendar/sources", 401, false, "POST", {});
  // Deliberately invalid bodies and a nonexistent synthetic ID. Never send an
  // authenticated account write, password attempt or upload to live accounts.
  await check("/api/users", 401, false, "POST", {});
  await check("/api/account", 401, false, "PATCH", {});
  await check("/api/account/password", 401, false, "POST", {});
  const absentUser = `/api/users/smoke-${randomUUID()}`;
  await check(absentUser, 401, false, "PATCH", {});
  await check(absentUser, 401, false, "DELETE", {});
  await check(`${absentUser}/reset-password`, 401, false, "POST", {});
  for (const method of ["GET", "POST", "DELETE"]) await check(`${absentUser}/avatar`, 401, false, method, {});
  async function accountRead(route) {
    const response = await check(route, 200, true);
    try { return await response.json(); }
    catch { throw Error(`${route} returned an unreadable public response.`); }
  }
  const session = await accountRead("/api/auth/session");
  publicFields(session, ["access"], "Session read");
  publicFields(session.access, ["user", "role", "permissions", "home", "localDevelopment"], "Session access");
  publicUser(session.access.user);
  const access = session.access;
  const adminPermissions = ["overview", "people", "upwork", "sources", "integrations", "chat", "users", "calendar"];
  if (access.role !== "admin" || access.user.role !== "admin" || !access.user.active || access.user.requirePasswordChange || access.localDevelopment !== false || access.home !== "/" || !Array.isArray(access.permissions) || JSON.stringify([...access.permissions].sort()) !== JSON.stringify(adminPermissions.sort())) throw Error("Smoke session did not resolve to a ready signed-in administrator.");
  const account = await accountRead("/api/account");
  publicFields(account, ["user", "readOnly", "localDevelopment"], "Self-account read");
  publicUser(account.user);
  if (account.user.id !== access.user.id || typeof account.readOnly !== "boolean" || account.localDevelopment !== false) throw Error("Self-account read did not match the signed-in administrator.");
  const users = await accountRead("/api/users");
  publicFields(users, ["users", "currentUserId", "roles", "readOnly"], "User directory read");
  if (!Array.isArray(users.users) || !users.users.length || users.users.length > 200 || !Array.isArray(users.roles) || users.roles.length !== 4 || typeof users.readOnly !== "boolean" || users.readOnly !== account.readOnly || users.currentUserId !== access.user.id) throw Error("User directory metadata is invalid.");
  users.users.forEach(publicUser);
  const calendar = await (await check(calendarRoute, 200, true)).json();
  if (!["DEMO", "GOOGLE"].includes(calendar.mode) || !Array.isArray(calendar.events) || !Array.isArray(calendar.sources) || calendar.sources.some(source => source.error)) throw Error("Calendar read failed or reported a source error.");
  for (const role of users.roles) {
    publicFields(role, ["id", "label", "description", "sections"], "Role definition");
    if (!["admin", "bd", "hr", "social"].includes(role.id) || typeof role.label !== "string" || typeof role.description !== "string" || !Array.isArray(role.sections) || role.sections.some(section => typeof section !== "string")) throw Error("Role definition is invalid.");
  }
  if (new Set(users.roles.map(role => role.id)).size !== 4 || !users.users.some(user => user.id === access.user.id && user.active && user.role === "admin" && !user.requirePasswordChange)) throw Error("The user directory is missing the signed-in administrator or supported roles.");
  await check("/account", 200, true);
  await check("/users", 200, true);
  await check("/bd/upwork", 200, true);
  await check("/calendar", 200, true);
  await check("/api/dashboard", 401);
  await check("/api/chat/status", 401);
  await check("/api/integrations/routines", 401);
  await check("/api/project-catalog", 401);
  await check("/api/integrations/writing", 401);
  await check("/api/integrations/routines/thread", 401);
  await check("/api/integrations/proposal-context", 401);
  await check("/api/people/media", 401);
  await check("/api/people/media", 401, false, "POST", {});
  await check("/api/people/employees/synthetic-smoke-employee/media?kind=photo", 401);
  await check("/api/integrations/manual-job", 401, false, "POST", {});
  await check("/api/mcp", 401, false, "POST");
  const routines = await (await check("/api/integrations/routines", 200, true)).json();
  const employeeMedia = await (await check("/api/people/media", 200, true)).json();
  if (typeof employeeMedia.configured !== "boolean" || !Array.isArray(employeeMedia.matches) || employeeMedia.error) throw Error("Employee photo source read did not load correctly.");
  const photoMatch = employeeMedia.matches.find(row => (typeof row.photo === "string" ? row.photo : row.photo?.status) === "matched");
  if (photoMatch) {
    const imageResponse = await check(`/api/people/employees/${encodeURIComponent(photoMatch.employeeId)}/media?kind=photo`, 200, true);
    const image = Buffer.from(await imageResponse.arrayBuffer());
    if (image.toString("ascii", 0, 4) !== "RIFF" || image.toString("ascii", 8, 12) !== "WEBP") throw Error("Employee portrait did not return a processed image.");
  }
  // Authenticated deployment probes stay read-only: the updater deliberately
  // blocks unsafe methods while its drain marker is present.
  if (routines.manualJob !== null && (typeof routines.manualJob?.recordId !== "string" || !routines.manualJob.recordId.startsWith("manual-job:"))) throw Error("Manual job slot did not load correctly.");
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
