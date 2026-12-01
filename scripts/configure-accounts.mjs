import { randomBytes, scryptSync } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, existsSync, renameSync } from "node:fs";
import { execFileSync } from "node:child_process";

// Run locally: node scripts/configure-accounts.mjs email1 email2 [--publish] [--local]
// Generated passwords are written only to a gitignored owner handoff file.
const local = process.argv.includes("--local");
const emails = process.argv.slice(2).filter(a => !a.startsWith("--")).map(a => a.trim().toLowerCase());
if ((!emails.length && !(local && existsSync(".data/dashboard-accounts.json"))) || emails.some(e => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) || new Set(emails).size !== emails.length) throw Error("Provide unique account email addresses, or use --local to reuse the existing account handoff file.");
mkdirSync(".data", { recursive: true });
const path = ".data/dashboard-accounts.json";
let config;
if (existsSync(path)) {
  config = JSON.parse(readFileSync(path, "utf8"));
  if (emails.length && JSON.stringify(config.accounts.map(a => a.email)) !== JSON.stringify(emails)) throw Error("Existing account set differs. Review the local account file before replacing it.");
} else {
  const accounts = emails.map(email => {
    const password = randomBytes(24).toString("base64url");
    const salt = randomBytes(16).toString("hex");
    return { email, password, salt, hash: scryptSync(password, salt, 64).toString("hex") };
  });
  config = { secret: randomBytes(48).toString("base64url"), accounts };
  writeFileSync(path, JSON.stringify(config, null, 2), { mode: 0o600, flag: "wx" });
}
if (local) {
  if (typeof config.secret !== "string" || config.secret.length < 32 || !Array.isArray(config.accounts) || !config.accounts.length || config.accounts.length > 20 || !config.accounts.every(a => a && typeof a.email === "string" && /^[a-f0-9]{32}$/.test(a.salt) && /^[a-f0-9]{128}$/.test(a.hash))) throw Error("The saved local account configuration is invalid; nothing was changed.");
  const values = {
    DASHBOARD_SESSION_SECRET: config.secret,
    DASHBOARD_USERS_JSON: JSON.stringify(config.accounts.map(({ email, salt, hash }) => ({ email, salt, hash }))),
  };
  const seen = new Set();
  const lines = (existsSync(".env.local") ? readFileSync(".env.local", "utf8") : "").split(/\r?\n/);
  const output = lines.flatMap(line => {
    const key = line.match(/^\s*(?:export\s+)?(DASHBOARD_SESSION_SECRET|DASHBOARD_USERS_JSON)\s*=/)?.[1];
    if (!key) return [line];
    if (seen.has(key)) return [];
    seen.add(key);
    return [`${key}='${values[key].replace(/'/g, "\\u0027")}'`];
  });
  for (const [key, value] of Object.entries(values)) if (!seen.has(key)) output.push(`${key}='${value.replace(/'/g, "\\u0027")}'`);
  writeFileSync(".env.local.auth-update", output.join("\n").replace(/\n*$/, "\n"), { mode: 0o600, flag: "wx" });
  renameSync(".env.local.auth-update", ".env.local");
  console.log("Configured local login using the existing accounts. Passwords unchanged; unrelated environment settings preserved.");
}
if (process.argv.includes("--publish")) {
  const values = { DASHBOARD_SESSION_SECRET: config.secret, DASHBOARD_USERS_JSON: JSON.stringify(config.accounts.map(({email,salt,hash}) => ({email,salt,hash}))) };
  for (const [name, value] of Object.entries(values)) {
    try {
      execFileSync("cmd.exe", ["/d", "/s", "/c", `npx --yes vercel@latest env add ${name} --environment production --sensitive --force --yes`], { input: value, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      console.log(`Configured ${name}.`);
    } catch { throw Error(`Could not configure ${name}; credential output suppressed.`); }
  }
}
console.log("Account handoff saved to .data/dashboard-accounts.json. Never commit or upload this file.");
