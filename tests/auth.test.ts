import test from "node:test";
import assert from "node:assert/strict";
import { scryptSync } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { accounts, authConfigured, createSession, sessionEmail, verifyPassword, authorized, dashboardOrigin, validOrigin } from "../lib/auth";
import { POST as login } from "../app/api/auth/login/route";
import { POST as logout } from "../app/api/auth/logout/route";
import { middleware } from "../middleware";
import { POST as mcp } from "../app/api/mcp/route";

test("authentication fails closed, validates credentials, guards routes, and clears sessions", async () => {
  const original = { ...process.env };
  try {
    process.env.VERCEL = "1";
    process.env.DASHBOARD_ORIGIN = "https://dashboard.example.com";
    delete process.env.DASHBOARD_USERS_JSON;
    delete process.env.DASHBOARD_SESSION_SECRET;
    const req = (path: string, body?: unknown, cookie?: string, origin = "https://dashboard.example.com") => new NextRequest(`https://dashboard.example.com${path}`, { method: body ? "POST" : "GET", headers: { host: "dashboard.example.com", origin, "content-type": "application/json", ...(cookie ? { cookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    assert.equal(authConfigured(), false);
    assert.equal(authorized(req("/")), false);
    assert.equal(middleware(req("/people/employees")).status, 307);
    assert.equal(middleware(req("/api/dashboard")).status, 401);
    assert.equal(middleware(req("/brand/logo.jpg")).headers.get("x-middleware-next"), "1");
    assert.equal(middleware(req("/brand-private")).status, 307);
    assert.equal((await login(req("/api/auth/login", { email: "owner@example.com", password: "password" }))).status, 503);
    const salt = "a".repeat(32);
    process.env.DASHBOARD_USERS_JSON = JSON.stringify([{ email: "owner@example.com", salt, hash: scryptSync("a long test password", salt, 64).toString("hex") }]);
    process.env.DASHBOARD_SESSION_SECRET = "s".repeat(48);
    assert.equal(verifyPassword("owner@example.com", "wrong"), undefined);
    assert.equal(verifyPassword("other@example.com", "a long test password"), undefined);
    const token = createSession(accounts()[0]);
    assert.equal(sessionEmail(token), "owner@example.com");
    assert.equal(sessionEmail(token + "x"), undefined);
    assert.equal(sessionEmail("malformed"), undefined);
    assert.equal(authorized(req("/", undefined, `agency_session=${token}`)), true);
    const response = await login(req("/api/auth/login", { email: "Owner@example.com", password: "a long test password" }));
    assert.equal(response.status, 200);
    assert.match(response.headers.get("set-cookie")!, /HttpOnly/i);
    assert.match(response.headers.get("set-cookie")!, /Secure/i);
    assert.match(response.headers.get("set-cookie")!, /SameSite=strict/i);
    assert.equal(validOrigin(req("/", undefined, undefined, "https://evil.example")), false);
    assert.equal((await login(req("/api/auth/login", {}, undefined, "https://evil.example"))).status, 403);
    for (let i = 0; i < 5; i++) assert.equal((await login(req("/api/auth/login", { email: "bad@example.com", password: "wrong" }))).status, 401);
    assert.equal((await login(req("/api/auth/login", { email: "bad@example.com", password: "wrong" }))).status, 429);
    const out = await logout(req("/api/auth/logout", {}));
    assert.match(out.headers.get("set-cookie")!, /Max-Age=0/);
    process.env.DASHBOARD_USERS_JSON = "[]";
    assert.equal(sessionEmail(token), undefined);

    process.env.DASHBOARD_USERS_JSON = JSON.stringify([{ email: "owner@example.com", salt, hash: scryptSync("a long test password", salt, 64).toString("hex") }]);
    const localLogin = (origin: string) => new NextRequest("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { host: "localhost:3000", origin, "content-type": "application/json" },
      body: JSON.stringify({ email: "owner@example.com", password: "a long test password" }),
    });
    Reflect.set(process.env, "NODE_ENV", "production");
    assert.equal((await login(localLogin("http://localhost:3000"))).status, 403);
    delete process.env.VERCEL;
    assert.equal((await login(localLogin("http://localhost:3001"))).status, 403);
    const localResponse = await login(localLogin("http://localhost:3000"));
    assert.equal(localResponse.status, 200);
    assert.doesNotMatch(localResponse.headers.get("set-cookie")!, /; Secure/i);
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in original)) delete process.env[name];
    Object.assign(process.env, original);
  }
});

test("local accounts work without environment setup while hosted login never reads the handoff file", async () => {
  const originalEnvironment = { ...process.env };
  const originalDirectory = process.cwd();
  const directory = await mkdtemp(path.join(os.tmpdir(), "te-local-login-"));
  const salt = "b".repeat(32);
  const account = { email: "local-owner@example.com", salt, hash: scryptSync("local test password", salt, 64).toString("hex") };
  try {
    await mkdir(path.join(directory, ".data"));
    await writeFile(path.join(directory, ".data", "dashboard-accounts.json"), JSON.stringify({ secret: "t".repeat(48), accounts: [{ ...account, password: "local test password" }] }), { mode: 0o600 });
    await writeFile(path.join(directory, ".env.local"), "DATA_MODE=DEMO\n# Keep this comment\nDASHBOARD_USERS_JSON=[invalid]\nDASHBOARD_SESSION_SECRET=invalid\n", { mode: 0o600 });
    const setupOutput = execFileSync(process.execPath, [path.join(originalDirectory, "scripts", "configure-accounts.mjs"), "--local"], { cwd: directory, encoding: "utf8" });
    const environmentFile = await readFile(path.join(directory, ".env.local"), "utf8");
    assert.match(environmentFile, /DATA_MODE=DEMO\n# Keep this comment/);
    assert.match(environmentFile, /DASHBOARD_SESSION_SECRET='t{48}'/);
    const encodedAccounts = environmentFile.split("\n").find(line => line.startsWith("DASHBOARD_USERS_JSON="))!.slice("DASHBOARD_USERS_JSON='".length, -1);
    assert.deepEqual(JSON.parse(encodedAccounts), [account]);
    assert.doesNotMatch(environmentFile, /local test password/);
    assert.doesNotMatch(setupOutput, /local test password/);
    execFileSync(process.execPath, [path.join(originalDirectory, "scripts", "configure-accounts.mjs"), "--local"], { cwd: directory, encoding: "utf8" });
    assert.equal(await readFile(path.join(directory, ".env.local"), "utf8"), environmentFile, "re-running setup preserves the existing account settings");
    process.chdir(directory);
    delete process.env.VERCEL;
    delete process.env.DASHBOARD_USERS_JSON;
    delete process.env.DASHBOARD_SESSION_SECRET;
    Reflect.set(process.env, "NODE_ENV", "production");

    assert.equal(authConfigured(), true);
    assert.deepEqual(accounts(), [account], "only email, salt and hash leave the local account reader");
    assert.equal(verifyPassword(account.email, "wrong password"), undefined);
    assert.deepEqual(verifyPassword(account.email, "local test password"), account);
    const response = await login(new NextRequest("http://127.0.0.1:3000/api/auth/login", {
      method: "POST",
      headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000", "content-type": "application/json" },
      body: JSON.stringify({ email: account.email, password: "local test password" }),
    }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    const token = createSession(account);
    assert.equal(sessionEmail(token), account.email);
    assert.equal(authorized(new NextRequest("http://127.0.0.1:3000/api/dashboard")), false);
    assert.equal(authorized(new NextRequest("http://127.0.0.1:3000/api/dashboard", { headers: { cookie: `agency_session=${token}` } })), true);

    process.env.DASHBOARD_USERS_JSON = "[]";
    assert.equal(authConfigured(), false, "an explicitly empty environment account list does not revive local accounts");
    process.env.DASHBOARD_USERS_JSON = "not json";
    assert.equal(authConfigured(), false);
    delete process.env.DASHBOARD_USERS_JSON;
    process.env.VERCEL = "1";
    assert.equal(authConfigured(), false, "Vercel ignores even a valid local account file");
    assert.deepEqual(accounts(), []);
  } finally {
    process.chdir(originalDirectory);
    for (const name of Object.keys(process.env)) if (!(name in originalEnvironment)) delete process.env[name];
    Object.assign(process.env, originalEnvironment);
    await rm(directory, { recursive: true, force: true });
  }
});

test("VPS production protects CLI chat and MCP without disabling personal loopback development", async () => {
  const original = { ...process.env };
  try {
    delete process.env.VERCEL;
    delete process.env.MCP_BEARER_TOKEN;
    process.env.DASHBOARD_USERS_JSON = "[]";
    Reflect.set(process.env, "NODE_ENV", "production");
    const req = (pathname: string, token?: string) => new NextRequest(`http://127.0.0.1:3100${pathname}`, { headers: { host: "127.0.0.1:3100", ...(token ? { cookie: `agency_session=${token}` } : {}) } });
    assert.equal(middleware(req("/chat")).status, 307);
    for (const route of ["/api/chat/status", "/api/chat/config", "/api/chat/conversations", "/api/chat/stream", "/api/integrations/routines/run"]) assert.equal(middleware(req(route)).status, 401, route);
    const mcpRequest = () => new NextRequest("http://127.0.0.1:3100/api/mcp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    assert.equal((await mcp(mcpRequest())).status, 401, "production MCP cannot inherit the unauthenticated local-development fallback");
    const salt = "c".repeat(32);
    process.env.DASHBOARD_USERS_JSON = JSON.stringify([{ email: "vps-owner@example.com", salt, hash: scryptSync("synthetic password", salt, 64).toString("hex") }]);
    process.env.DASHBOARD_SESSION_SECRET = "v".repeat(48);
    const token = createSession(accounts()[0]);
    for (const route of ["/chat", "/api/chat/status", "/api/chat/stream", "/api/integrations/routines/run"]) assert.equal(middleware(req(route, token)).headers.get("x-middleware-next"), "1", route);
    process.env.DASHBOARD_ORIGIN = "https://192.0.2.1";
    const proxyRequest = new NextRequest("http://localhost:3000/api/auth/login", { method: "POST", headers: { host: "192.0.2.1", origin: "https://192.0.2.1", "content-type": "application/json" }, body: JSON.stringify({ email: "vps-owner@example.com", password: "synthetic password" }) });
    assert.equal(dashboardOrigin(proxyRequest), "https://192.0.2.1");
    assert.equal(validOrigin(proxyRequest), true);
    const proxyLogin = await login(proxyRequest);
    assert.equal(proxyLogin.status, 200);
    assert.match(proxyLogin.headers.get("set-cookie")!, /; Secure/i, "HTTPS reverse-proxy login must retain secure cookies");
    const proxyPage = new NextRequest("http://localhost:3000/chat", { headers: { host: "192.0.2.1" } });
    assert.equal(middleware(proxyPage).headers.get("location"), "https://192.0.2.1/login");
    const proxyLogout = await logout(proxyRequest);
    assert.equal(proxyLogout.headers.get("location"), "https://192.0.2.1/login");
    assert.match(proxyLogout.headers.get("set-cookie")!, /; Secure/i);
    assert.throws(() => dashboardOrigin(new NextRequest("http://localhost/api/dashboard", { headers: { host: "untrusted.example" } })));
    delete process.env.DASHBOARD_ORIGIN;
    assert.throws(() => dashboardOrigin(proxyRequest), /protected dashboard HTTPS origin/);
    Reflect.set(process.env, "NODE_ENV", "development");
    assert.equal(middleware(req("/chat")).headers.get("x-middleware-next"), "1");
    assert.equal(middleware(req("/api/chat/status")).headers.get("x-middleware-next"), "1");
    assert.equal((await mcp(mcpRequest())).status, 200);
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in original)) delete process.env[name];
    Object.assign(process.env, original);
  }
});
