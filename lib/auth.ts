import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { bootstrapConfiguration, type Account } from "./auth-bootstrap";
import { loginEligible, publicUser, readUsers, type ManagedUser } from "./user-store";
import { passwordChangeRoute, roleHome, rolePermissions, routeAllowed, type WorkspaceAccess } from "./user-roles";

export const cookieName = "agency_session";
export const sessionSeconds = 8 * 60 * 60;
function configuration(): { accounts: Account[]; secret?: string } {
  const secret = bootstrapConfiguration().secret;
  try { return { accounts: readUsers().filter(loginEligible).map(({ email, salt, hash }) => ({ email, salt, hash })), secret }; }
  catch { return { accounts: [], secret }; }
}

export function accounts(): Account[] {
  return configuration().accounts;
}
export function authRequired() {
  // Local development is loopback-only and intentionally personal. Hosted
  // deployments and production starts retain the dashboard account guard.
  return !!process.env.VERCEL || process.env.NODE_ENV === "production";
}
export function authConfigured() {
  const config = configuration();
  return (config.secret?.length || 0) >= 32 && config.accounts.length > 0;
}
function signature(value: string) {
  const secret = configuration().secret;
  if (!secret || secret.length < 32) throw Error("Login is not configured.");
  return createHmac("sha256", secret).update(value).digest("base64url");
}
function accountRevision(account: Account) {
  const user = readUsers().find(user => user.email === account.email);
  return signature(user?.sessionVersion ? `${account.hash}:${user.sessionVersion}` : account.hash);
}
export function createSession(account: Account) {
  if (!authConfigured()) throw Error("Login is not configured.");
  const body = Buffer.from(JSON.stringify({ email: account.email, revision: accountRevision(account), exp: Date.now() + sessionSeconds * 1000, nonce: randomBytes(16).toString("hex") })).toString("base64url");
  return body + "." + signature(body);
}
export function sessionEmail(token?: string): string | undefined {
  if (!authConfigured() || !token || token.length > 2048) return;
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return;
    const expected = Buffer.from(signature(parts[0]));
    const actual = Buffer.from(parts[1]);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return;
    const value = JSON.parse(Buffer.from(parts[0], "base64url").toString());
    const account = accounts().find(a => a.email === value.email);
    if (!account || value.revision !== accountRevision(account) || !Number.isFinite(value.exp) || value.exp <= Date.now() || value.exp > Date.now() + sessionSeconds * 1000) return;
    return account.email;
  } catch { return; }
}
export function authorized(req: NextRequest) {
  const access = requestAccess(req);
  if (!access) return false;
  if (access.user?.requirePasswordChange && !passwordChangeRoute(req.nextUrl.pathname, req.method)) return false;
  return routeAllowed(access.role, req.nextUrl.pathname, req.method);
}
export function authenticated(req: NextRequest) { return !authRequired() || !!sessionEmail(req.cookies.get(cookieName)?.value); }
export function signedInUser(req: NextRequest): ManagedUser | undefined {
  const email = sessionEmail(req.cookies.get(cookieName)?.value);
  if (!email) return;
  try { return readUsers().find(user => user.email === email && loginEligible(user)); } catch { return; }
}
export function requestAccess(req: NextRequest): WorkspaceAccess | undefined {
  const user = signedInUser(req);
  if (user) return { user: publicUser(user), role: user.role, permissions: rolePermissions(user.role), home: roleHome(user.role), localDevelopment: false };
  if (!authRequired()) return { user: null, role: "admin", permissions: rolePermissions("admin"), home: "/", localDevelopment: true };
}
// Public expiry metadata only; the signed cookie itself never leaves the
// server. This prevents an in-memory UI snapshot outliving its login session.
export function sessionExpiresAt(req: NextRequest): number | undefined {
  if (!authRequired()) return;
  const token = req.cookies.get(cookieName)?.value;
  if (!sessionEmail(token)) return;
  return JSON.parse(Buffer.from(token!.split(".")[0], "base64url").toString()).exp;
}
export function verifyPassword(email: string, password: string) {
  const list = accounts();
  const account = list.find(a => a.email === email.trim().toLowerCase());
  const salt = account?.salt || "0".repeat(32);
  const actual = scryptSync(password, salt, 64);
  const expected = Buffer.from(account?.hash || "0".repeat(128), "hex");
  return timingSafeEqual(actual, expected) ? account : undefined;
}
export function validOrigin(req: NextRequest) {
  try { return req.headers.get("origin") === dashboardOrigin(req); }
  catch { return false; }
}
export function dashboardOrigin(req: NextRequest) {
  const host = req.headers.get("host") || "";
  if (!process.env.VERCEL && /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host)) {
    return `${req.nextUrl.protocol}//${host}`;
  }
  if (!authRequired()) throw Error("This development server accepts localhost requests only.");
  const origin = process.env.DASHBOARD_ORIGIN;
  if (origin && origin.startsWith("https://")) {
    const parsed = new URL(origin);
    if (parsed.origin === origin && host === parsed.host) return origin;
  }
  throw Error("Configure the protected dashboard HTTPS origin and use its exact host.");
}
