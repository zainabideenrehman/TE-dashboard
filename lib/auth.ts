import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { NextRequest } from "next/server";

export const cookieName = "agency_session";
export const sessionSeconds = 8 * 60 * 60;
type Account = { email: string; salt: string; hash: string };

function accountList(value: unknown): Account[] {
  if (!Array.isArray(value) || !value.length || value.length > 20) return [];
  if (!value.every(account => account && typeof account === "object" && typeof account.email === "string" && /^[a-f0-9]{32}$/.test(account.salt) && /^[a-f0-9]{128}$/.test(account.hash))) return [];
  // Never expose the handoff file's plaintext password field to callers.
  return value.map(({ email, salt, hash }) => ({ email, salt, hash }));
}

function configuration(): { accounts: Account[]; secret?: string } {
  const environmentUsers = process.env.DASHBOARD_USERS_JSON;
  const environmentSecret = process.env.DASHBOARD_SESSION_SECRET;
  // An explicit environment account list always wins, including [] or invalid
  // configuration. Hosted deployments must never read the local handoff file.
  if (process.env.VERCEL || environmentUsers?.trim()) {
    try {
      return { accounts: accountList(JSON.parse(environmentUsers || "[]")), secret: environmentSecret };
    } catch {
      return { accounts: [], secret: environmentSecret };
    }
  }

  try {
    const local = JSON.parse(readFileSync(path.join(process.cwd(), ".data", "dashboard-accounts.json"), "utf8"));
    return {
      accounts: accountList(local.accounts),
      secret: environmentSecret || (typeof local.secret === "string" ? local.secret : undefined),
    };
  } catch {
    return { accounts: [], secret: environmentSecret };
  }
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
export function createSession(account: Account) {
  if (!authConfigured()) throw Error("Login is not configured.");
  const body = Buffer.from(JSON.stringify({ email: account.email, revision: signature(account.hash), exp: Date.now() + sessionSeconds * 1000, nonce: randomBytes(16).toString("hex") })).toString("base64url");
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
    if (!account || value.revision !== signature(account.hash) || !Number.isFinite(value.exp) || value.exp <= Date.now() || value.exp > Date.now() + sessionSeconds * 1000) return;
    return account.email;
  } catch { return; }
}
export function authorized(req: NextRequest) {
  return !authRequired() || !!sessionEmail(req.cookies.get(cookieName)?.value);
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
