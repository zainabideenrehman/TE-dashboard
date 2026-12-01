import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile, chmod } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Export only explicit runtime configuration. Never export the environment as a
// whole, CLI caches, model API keys, GitHub OAuth, Blob tokens or plaintext login.
export async function prepareVpsConfiguration(root, output, origin, environment) {
  const parsedOrigin = new URL(origin);
  if (parsedOrigin.protocol !== "https:" || parsedOrigin.origin !== origin) throw Error("Use an exact HTTPS origin without a path.");
  const destination = path.resolve(output);
  const privateRoot = path.join(path.resolve(root), ".data") + path.sep;
  if (!destination.startsWith(privateRoot)) throw Error("Export destination must be inside the repository's private .data directory.");
  const localAccounts = async () => {
    try { return JSON.parse(await readFile(path.join(root, ".data", "dashboard-accounts.json"), "utf8")).accounts; }
    catch { return []; }
  };
  const accounts = environment.DASHBOARD_USERS_JSON?.trim() ? JSON.parse(environment.DASHBOARD_USERS_JSON) : await localAccounts();
  if (!Array.isArray(accounts) || !accounts.length || accounts.length > 20 || !accounts.every(a => a && typeof a.email === "string" && /^[a-f0-9]{32}$/.test(a.salt) && /^[a-f0-9]{128}$/.test(a.hash))) throw Error("Valid existing dashboard account hashes are required. Nothing was exported.");
  if (environment.DATA_MODE !== "GOOGLE") throw Error("This export requires the configured GOOGLE mode.");
  const credential = environment.GOOGLE_APPLICATION_CREDENTIALS
    ? await readFile(path.resolve(root, environment.GOOGLE_APPLICATION_CREDENTIALS), "utf8")
    : environment.GOOGLE_SERVICE_ACCOUNT_JSON;
  const serviceAccount = JSON.parse(credential || "null");
  if (serviceAccount?.type !== "service_account" || !serviceAccount.private_key || !serviceAccount.client_email) throw Error("A configured Google service account is required. Nothing was exported.");
  const registry = JSON.parse(await readFile(path.join(root, ".data", "registry-google.json"), "utf8"));
  if (!Array.isArray(registry.sources) || !registry.sources.length) throw Error("No configured Google sources were found.");
  // Keep published mappings and inspection anchors, not business-record caches.
  for (const source of registry.sources) { delete source.data; delete source.lastRefresh; delete source.lastAttempt; delete source.previewApproval; }
  await mkdir(destination, { recursive: true, mode: 0o700 });
  await chmod(destination, 0o700);
  const values = {
    DATA_MODE: "GOOGLE", CONFIG_STORAGE: "local", DASHBOARD_ORIGIN: origin,
    DASHBOARD_SESSION_SECRET: randomBytes(48).toString("base64url"),
    DASHBOARD_USERS_JSON: JSON.stringify(accounts.map(({ email, salt, hash }) => ({ email, salt, hash }))),
    GOOGLE_APPLICATION_CREDENTIALS: "/app/key/google-service-account.json",
    PROPOSAL_RUN_TIMEOUT_MS: "180000",
  };
  const encoded = Object.entries(values).map(([key, value]) => `${key}='${value.replace(/'/g, "\\u0027")}'`).join("\n") + "\n";
  // Refuse accidental replacement/rotation of a previously exported secret.
  await writeFile(path.join(destination, "runtime.env"), encoded, { mode: 0o600, flag: "wx" });
  await writeFile(path.join(destination, "google-service-account.json"), JSON.stringify(serviceAccount), { mode: 0o600, flag: "wx" });
  await writeFile(path.join(destination, "registry-google.json"), JSON.stringify(registry), { mode: 0o600, flag: "wx" });
  return { accounts: accounts.length, sources: registry.sources.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const root = process.cwd();
    const require = createRequire(import.meta.url);
    require("@next/env").loadEnvConfig(root, true, { info() {}, error() {} }, true);
    const summary = await prepareVpsConfiguration(root, process.argv[2] || path.join(root, ".data", "vps-export"), process.argv[3] || "", process.env);
    console.log(`Prepared private VPS configuration: ${summary.accounts} account hashes, ${summary.sources} sources. No credentials were printed. CLI authentication is not included.`);
  } catch {
    console.error("VPS configuration export failed. Check the origin, existing account hashes, Google credentials and a fresh .data output directory. Sensitive values suppressed.");
    process.exitCode = 1;
  }
}
