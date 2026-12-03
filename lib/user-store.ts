import { createHash, randomBytes, randomUUID, scryptSync } from "node:crypto";
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { bootstrapConfiguration, type Account } from "./auth-bootstrap";
import { isUserRole, type PublicUser } from "./user-roles";

export type ManagedUser = PublicUser & Account & { temporaryPasswordExpiresAt?: string; sessionVersion?: number };
type UserState = { schemaVersion: 1; users: ManagedUser[] };
export class UserError extends Error { constructor(message: string, public status = 400) { super(message); } }
export function userStorageWritable() { return !process.env.VERCEL && !process.env.K_SERVICE; }
function stateFile() {
  const namespace = process.env.REGISTRY_NAMESPACE || "";
  if (namespace && !/^[a-zA-Z0-9-]{1,64}$/.test(namespace)) throw new UserError("Invalid account storage namespace.");
  return path.join(process.cwd(), ".data", `dashboard-users${namespace ? "-" + namespace : ""}.json`);
}
function seed(): UserState {
  const bootstrap = bootstrapConfiguration();
  return { schemaVersion: 1, users: bootstrap.accounts.map(account => ({ ...account, id: "bootstrap-" + createHash("sha256").update(account.email).digest("hex").slice(0, 24), ...bootstrap.profiles[account.email], active: true, requirePasswordChange: false, createdAt: "", updatedAt: "", version: 1 })) };
}
function validate(value: unknown): UserState {
  const state = value as UserState;
  if (!state || state.schemaVersion !== 1 || !Array.isArray(state.users) || !state.users.length || state.users.length > 200) throw new UserError("Account storage is invalid. Restore its last verified backup.", 503);
  const ids = new Set<string>(), emails = new Set<string>();
  for (const user of state.users) {
    if (!user || !/^[a-zA-Z0-9-]{1,80}$/.test(user.id) || ids.has(user.id) || !validEmail(user.email) || emails.has(user.email) || typeof user.name !== "string" || user.name.length > 120 || !isUserRole(user.role) || typeof user.active !== "boolean" || typeof user.requirePasswordChange !== "boolean" || !Number.isSafeInteger(user.version) || user.version < 1 || !/^[a-f0-9]{32}$/.test(user.salt) || !/^[a-f0-9]{128}$/.test(user.hash) || typeof user.createdAt !== "string" || typeof user.updatedAt !== "string" || (user.avatarVersion !== undefined && !/^[a-f0-9]{32}$/.test(user.avatarVersion)) || (user.sessionVersion !== undefined && (!Number.isSafeInteger(user.sessionVersion) || user.sessionVersion < 0)) || (user.temporaryPasswordExpiresAt !== undefined && !Number.isFinite(Date.parse(user.temporaryPasswordExpiresAt)))) throw new UserError("Account storage is invalid. Restore its last verified backup.", 503);
    ids.add(user.id); emails.add(user.email);
  }
  if (!state.users.some(user => user.active && user.role === "admin")) throw new UserError("Account storage has no active administrator.", 503);
  return state;
}
export function readUsers(): ManagedUser[] {
  // Explicit invalid/empty bootstrap settings remain a fail-closed operator
  // switch. An existing database never revives login when these are removed.
  if (!bootstrapConfiguration().accounts.length) return [];
  if (!userStorageWritable()) return seed().users;
  try {
    const file = stateFile(), stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 2_000_000) throw new UserError("Account storage is invalid.", 503);
    return validate(JSON.parse(readFileSync(file, "utf8"))).users;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return seed().users;
    if (error instanceof UserError) throw error;
    throw new UserError("Account storage could not be read; login is disabled until it is repaired.", 503);
  }
}
export function publicUser(user: ManagedUser): PublicUser {
  const { id, email, name, role, active, requirePasswordChange, avatarVersion, createdAt, updatedAt, version } = user;
  return { id, email, name, role, active, requirePasswordChange, ...(avatarVersion ? { avatarVersion } : {}), createdAt, updatedAt, version };
}
export function loginEligible(user: ManagedUser) {
  return user.active && (!user.temporaryPasswordExpiresAt || Date.parse(user.temporaryPasswordExpiresAt) > Date.now());
}
function validEmail(value: unknown): value is string { return typeof value === "string" && value.length <= 254 && value === value.trim().toLowerCase() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value); }
function name(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 120 || /[\x00-\x1f]/.test(value)) throw new UserError("Enter a name of 1–120 characters.");
  return value.trim();
}
function commit<T>(change: (users: ManagedUser[]) => T): T {
  if (!userStorageWritable()) throw new UserError("User management needs the persistent VPS runtime. Vercel keeps its environment-configured accounts read-only.", 409);
  const file = stateFile(), folder = path.dirname(file);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  let lock: number;
  try { lock = openSync(file + ".lock", "wx", 0o600); }
  catch { throw new UserError("Another account change is in progress. Reload and retry.", 409); }
  let temporary: string | undefined;
  try {
    const users = structuredClone(readUsers());
    const result = change(users);
    validate({ schemaVersion: 1, users });
    temporary = file + ".pending-" + randomUUID();
    const fd = openSync(temporary, "wx", 0o600);
    try { writeFileSync(fd, JSON.stringify({ schemaVersion: 1, users })); fsyncSync(fd); }
    finally { closeSync(fd); }
    renameSync(temporary, file); temporary = undefined;
    return result;
  } finally {
    if (temporary) { try { unlinkSync(temporary); } catch {} }
    closeSync(lock); unlinkSync(file + ".lock");
  }
}
function target(users: ManagedUser[], id: string, version: unknown) {
  const user = users.find(item => item.id === id);
  if (!user) throw new UserError("User not found.", 404);
  if (version !== user.version) throw new UserError("This account changed in another tab. Reload before saving.", 409);
  return user;
}
function stamp(user: ManagedUser) { user.version++; user.updatedAt = new Date().toISOString(); }
function revokeSessions(user: ManagedUser) { user.sessionVersion = (user.sessionVersion || 0) + 1; }
function readyAdmin(users: ManagedUser[]) { return users.some(user => user.active && user.role === "admin" && !user.requirePasswordChange); }
function password(user: ManagedUser, value: string, temporary: boolean) {
  user.salt = randomBytes(16).toString("hex"); user.hash = scryptSync(value, user.salt, 64).toString("hex");
  user.requirePasswordChange = temporary;
  if (temporary) user.temporaryPasswordExpiresAt = new Date(Date.now() + 72 * 60 * 60_000).toISOString();
  else delete user.temporaryPasswordExpiresAt;
  revokeSessions(user);
}
export function createUser(value: Record<string, unknown>) {
  const email = typeof value.email === "string" ? value.email.trim().toLowerCase() : "";
  if (!validEmail(email)) throw new UserError("Enter a valid email address.");
  const displayName = name(value.name);
  if (!isUserRole(value.role)) throw new UserError("Choose Admin, BD, HR or Social media.");
  const role = value.role, temporaryPassword = randomBytes(18).toString("base64url");
  return commit(users => {
    if (users.length >= 200) throw new UserError("This workspace supports up to 200 users.");
    if (users.some(user => user.email === email)) throw new UserError("An account already uses this email address.", 409);
    const at = new Date().toISOString();
    const user: ManagedUser = { id: randomUUID(), email, name: displayName, role, active: true, requirePasswordChange: true, salt: "", hash: "", createdAt: at, updatedAt: at, version: 1 };
    password(user, temporaryPassword, true); users.push(user);
    return { user: publicUser(user), temporaryPassword };
  });
}
export function updateUser(id: string, value: Record<string, unknown>, actorId: string) {
  return commit(users => {
    const user = target(users, id, value.version);
    const beforeRole = user.role, beforeActive = user.active;
    if (value.name !== undefined) user.name = name(value.name);
    if (value.role !== undefined) { if (!isUserRole(value.role)) throw new UserError("Choose Admin, BD, HR or Social media."); user.role = value.role; }
    if (value.active !== undefined) {
      if (typeof value.active !== "boolean") throw new UserError("Choose an active or disabled account.");
      if (id === actorId && !value.active) throw new UserError("You cannot disable your own account.");
      user.active = value.active;
    }
    if (!readyAdmin(users)) throw new UserError("Keep at least one active admin with a permanent password. The other admin must finish first-login setup before you change this account.", 409);
    if (beforeRole !== user.role || beforeActive !== user.active) revokeSessions(user);
    stamp(user); return { user: publicUser(user) };
  });
}
export function removeUser(id: string, version: unknown, actorId: string) {
  return commit(users => {
    target(users, id, version);
    if (id === actorId) throw new UserError("You cannot delete your own account.");
    users.splice(users.findIndex(user => user.id === id), 1);
    if (!readyAdmin(users)) throw new UserError("The last active admin with a permanent password cannot be deleted.", 409);
    return { deleted: true };
  });
}
export function resetUserPassword(id: string, version: unknown, actorId: string) {
  if (id === actorId) throw new UserError("Use Account settings to change your own password.");
  const temporaryPassword = randomBytes(18).toString("base64url");
  return commit(users => { const user = target(users, id, version); password(user, temporaryPassword, true); if (!readyAdmin(users)) throw new UserError("Keep at least one active admin with a permanent password.", 409); stamp(user); return { user: publicUser(user), temporaryPassword }; });
}
export function changeUserPassword(id: string, newPassword: string, expectedHash: string) {
  if (newPassword.length < 12 || newPassword.length > 128) throw new UserError("Use a password of 12–128 characters.");
  return commit(users => { const user = users.find(item => item.id === id); if (!user?.active) throw new UserError("Account unavailable.", 403); if (user.hash !== expectedHash) throw new UserError("Your password changed during this request. Sign in again.", 409); password(user, newPassword, false); stamp(user); return user; });
}
export function setUserAvatar(id: string, expectedVersion: number, avatarVersion?: string) {
  return commit(users => { const user = target(users, id, expectedVersion); if (avatarVersion) user.avatarVersion = avatarVersion; else delete user.avatarVersion; stamp(user); return publicUser(user); });
}
