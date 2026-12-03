import { createHmac, randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import path from "node:path";

// Plain Node counterpart of lib/auth-bootstrap.ts, lib/user-store.ts and
// lib/auth.ts for container smoke scripts (no TypeScript/dev dependency).
// Keep these validation and session contracts aligned with those readers.
const maxBytes = 2_000_000;
const roles = new Set(["admin", "bd", "hr", "social"]);

function readJson(file, label) {
  let stat;
  try { stat = lstatSync(file); }
  catch (error) {
    if (error.code === "ENOENT") return;
    throw Error(`${label} could not be read safely.`);
  }
  let fd;
  try {
    if (!stat.isFile() || stat.size > maxBytes) throw Error();
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.size > maxBytes || opened.dev !== stat.dev || opened.ino !== stat.ino) throw Error();
    const bytes = Buffer.alloc(maxBytes + 1);
    let length = 0, count;
    while (length < bytes.length && (count = readSync(fd, bytes, length, bytes.length - length, null)) > 0) length += count;
    if (length > maxBytes) throw Error();
    return JSON.parse(bytes.toString("utf8", 0, length));
  } catch {
    // Never propagate filesystem paths, JSON fragments or account material.
    throw Error(`${label} is invalid or could not be read safely.`);
  } finally { if (fd !== undefined) closeSync(fd); }
}

function bootstrap() {
  const explicit = process.env.DASHBOARD_USERS_JSON;
  let users, secret = process.env.DASHBOARD_SESSION_SECRET;
  if (process.env.VERCEL || explicit?.trim()) {
    try { users = JSON.parse(explicit || "[]"); }
    catch { throw Error("Runtime authentication is not configured."); }
  } else {
    const local = readJson(path.join(process.cwd(), ".data", "dashboard-accounts.json"), "Bootstrap account storage");
    users = local?.accounts;
    secret ||= typeof local?.secret === "string" ? local.secret : undefined;
  }
  const emails = new Set();
  if (!Array.isArray(users) || !users.length || users.length > 200 || !users.every(user => {
    if (!user || typeof user.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email) || user.email !== user.email.trim().toLowerCase() || !/^[a-f0-9]{32}$/.test(user.salt) || !/^[a-f0-9]{128}$/.test(user.hash) || (user.role !== undefined && !roles.has(user.role)) || emails.has(user.email)) return false;
    emails.add(user.email); return true;
  }) || !secret || secret.length < 32) throw Error("Runtime authentication is not configured.");
  // Legacy handoff passwords/extra fields are never returned or imported.
  return { secret, users: users.map(({ email, hash, role }) => ({ email, hash, role: role || "admin", active: true, requirePasswordChange: false })) };
}

function managedUsers(value) {
  if (!value || value.schemaVersion !== 1 || !Array.isArray(value.users) || !value.users.length || value.users.length > 200) throw Error("Managed account storage is invalid.");
  const ids = new Set(), emails = new Set();
  for (const user of value.users) {
    if (!user || !/^[a-zA-Z0-9-]{1,80}$/.test(user.id) || ids.has(user.id) || typeof user.email !== "string" || user.email.length > 254 || user.email !== user.email.trim().toLowerCase() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email) || emails.has(user.email) || typeof user.name !== "string" || user.name.length > 120 || !roles.has(user.role) || typeof user.active !== "boolean" || typeof user.requirePasswordChange !== "boolean" || !Number.isSafeInteger(user.version) || user.version < 1 || !/^[a-f0-9]{32}$/.test(user.salt) || !/^[a-f0-9]{128}$/.test(user.hash) || typeof user.createdAt !== "string" || typeof user.updatedAt !== "string" || (user.avatarVersion !== undefined && !/^[a-f0-9]{32}$/.test(user.avatarVersion)) || (user.sessionVersion !== undefined && (!Number.isSafeInteger(user.sessionVersion) || user.sessionVersion < 0)) || (user.temporaryPasswordExpiresAt !== undefined && !Number.isFinite(Date.parse(user.temporaryPasswordExpiresAt)))) throw Error("Managed account storage is invalid.");
    ids.add(user.id); emails.add(user.email);
  }
  return value.users;
}

/** Return a short-lived admin cookie in memory only. Never log or persist it. */
export function dashboardSessionCookie({ ttlSeconds = 5 * 60 } = {}) {
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > 8 * 60 * 60) throw Error("Invalid smoke session lifetime.");
  // Validate bootstrap first: managed disk must not bypass an explicit [] or
  // invalid environment configuration used to disable production login.
  const config = bootstrap();
  let users = config.users;
  if (!process.env.VERCEL && !process.env.K_SERVICE) {
    const namespace = process.env.REGISTRY_NAMESPACE || "";
    if (namespace && !/^[a-zA-Z0-9-]{1,64}$/.test(namespace)) throw Error("Invalid account storage namespace.");
    const state = readJson(path.join(process.cwd(), ".data", `dashboard-users${namespace ? "-" + namespace : ""}.json`), "Managed account storage");
    // Only an absent file permits bootstrap. Corrupt/empty state never
    // resurrects a removed bootstrap owner or an obsolete password hash.
    if (state !== undefined) users = managedUsers(state);
  }
  const user = users.find(user => user.active && user.role === "admin" && !user.requirePasswordChange && (!user.temporaryPasswordExpiresAt || Date.parse(user.temporaryPasswordExpiresAt) > Date.now()));
  if (!user) throw Error("No active administrator with a permanent password is available for smoke checks.");
  const sign = value => createHmac("sha256", config.secret).update(value).digest("base64url");
  const revision = sign(user.sessionVersion ? `${user.hash}:${user.sessionVersion}` : user.hash);
  const body = Buffer.from(JSON.stringify({ email: user.email, revision, exp: Date.now() + ttlSeconds * 1000, nonce: randomBytes(16).toString("hex") })).toString("base64url");
  return `agency_session=${body}.${sign(body)}`;
}
