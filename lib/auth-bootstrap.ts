import { readFileSync } from "node:fs";
import path from "node:path";
import { isUserRole, type UserRole } from "./user-roles";

export type Account = { email: string; salt: string; hash: string };
type Bootstrap = { accounts: Account[]; secret?: string; profiles: Record<string, { name: string; role: UserRole }> };
function decode(value: unknown, secret?: string): Bootstrap {
  const empty = { accounts: [], secret, profiles: {} };
  if (!Array.isArray(value) || !value.length || value.length > 200) return empty;
  const emails = new Set<string>();
  if (!value.every(account => {
    if (!account || typeof account !== "object" || typeof account.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account.email) || account.email !== account.email.trim().toLowerCase() || !/^[a-f0-9]{32}$/.test(account.salt) || !/^[a-f0-9]{128}$/.test(account.hash) || (account.role !== undefined && !isUserRole(account.role)) || emails.has(account.email)) return false;
    emails.add(account.email); return true;
  })) return empty;
  return {
    accounts: value.map(({ email, salt, hash }) => ({ email, salt, hash })), secret,
    profiles: Object.fromEntries(value.map(account => [account.email, { name: typeof account.name === "string" ? account.name.slice(0, 120) : account.email.split("@")[0], role: account.role || "admin" }])),
  };
}
export function bootstrapConfiguration(): Bootstrap {
  const users = process.env.DASHBOARD_USERS_JSON, secret = process.env.DASHBOARD_SESSION_SECRET;
  if (process.env.VERCEL || users?.trim()) {
    try { return decode(JSON.parse(users || "[]"), secret); }
    catch { return { accounts: [], secret, profiles: {} }; }
  }
  try {
    const local = JSON.parse(readFileSync(path.join(process.cwd(), ".data", "dashboard-accounts.json"), "utf8"));
    // Legacy handoff passwords never leave this reader and are never imported.
    return decode(local.accounts, secret || (typeof local.secret === "string" ? local.secret : undefined));
  } catch { return { accounts: [], secret, profiles: {} }; }
}
