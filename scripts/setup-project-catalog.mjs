import http from "node:http";
import { createHmac, randomBytes } from "node:crypto";

// Run on loopback inside the dashboard's runtime environment. Uses only a
// short-lived in-memory dashboard session; never reads official CLI auth.
const args = process.argv.slice(2);
const value = name => args[args.indexOf(name) + 1];
try {
  if (!args.includes("--spreadsheet") || !args.includes("--tab-id")) throw Error("Usage: node scripts/setup-project-catalog.mjs --spreadsheet <id> --tab-id <number> [--base http://127.0.0.1:3000] [--publish]");
  const spreadsheetId = value("--spreadsheet"), tabId = Number(value("--tab-id"));
  if (!/^[\w-]{10,150}$/.test(spreadsheetId) || !/^\d+$/.test(value("--tab-id")) || !Number.isSafeInteger(tabId)) throw Error("Invalid spreadsheet or tab ID.");
  const base = new URL(args.includes("--base") ? value("--base") : "http://127.0.0.1:3000");
  if (base.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(base.hostname) || base.username || base.password || base.pathname !== "/" || base.search || base.hash) throw Error("Catalog setup must target an HTTP loopback origin.");
  const origin = process.env.NODE_ENV === "production" ? new URL(process.env.DASHBOARD_ORIGIN) : base;
  let cookie;
  if (process.env.NODE_ENV === "production") {
    const [account] = JSON.parse(process.env.DASHBOARD_USERS_JSON || "[]");
    const secret = process.env.DASHBOARD_SESSION_SECRET;
    if (origin.protocol !== "https:" || !account?.hash || !secret || secret.length < 32) throw Error("Runtime dashboard authentication is not configured.");
    const sign = text => createHmac("sha256", secret).update(text).digest("base64url");
    const body = Buffer.from(JSON.stringify({ email: account.email, revision: sign(account.hash), exp: Date.now() + 10 * 60_000, nonce: randomBytes(16).toString("hex") })).toString("base64url");
    cookie = `agency_session=${body}.${sign(body)}`;
  }
  async function call(route, payload) {
    return new Promise((resolve, reject) => {
      const body = payload ? JSON.stringify(payload) : undefined;
      const request = http.request({ hostname: base.hostname, port: base.port || 80, path: route, method: body ? "POST" : "GET", headers: { host: origin.host, origin: origin.origin, ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : {}) }, timeout: 180_000 }, response => {
        let data = "";
        response.on("data", chunk => { data += chunk; if (data.length > 24_000_000) response.destroy(Error("Unexpectedly large dashboard response.")); });
        response.on("error", reject);
        response.on("end", () => {
          try {
            const result = JSON.parse(data);
            if (response.statusCode !== 200 || result.error) throw Error(`Catalog request failed (${response.statusCode}): ${result.error || "check dashboard logs"}`);
            resolve(result);
          } catch (error) { reject(error); }
        });
      });
      request.on("timeout", () => request.destroy(Error("Catalog request timed out."))); request.on("error", reject);
      request.end(body);
    });
  }
  let catalog = await call("/api/project-catalog");
  let source = catalog.sources.find(item => item.spreadsheetId === spreadsheetId && item.tabId === tabId);
  if (!source) {
    const registry = await call("/api/dashboard", { action: "add", spreadsheetId, tabIds: [tabId], dataType: "project-catalog" });
    source = registry.sources.find(item => item.spreadsheetId === spreadsheetId && item.tabId === tabId && item.dataType === "project-catalog");
    if (!source) throw Error("The source was not registered as a safe project catalog.");
  }
  const sourceId = source.sourceId;
  const mapping = { id: "Employee ID", name: "Name", department: "Department", email: "Email", status: "Status", aliases: {}, statuses: {}, projectCatalog: { version: 1 } };
  await call("/api/dashboard", { action: "inspect", sourceId, mapping });
  const preview = await call("/api/dashboard", { action: "preview", sourceId, mapping });
  const projects = preview.projectCatalog || [];
  const report = { projects: projects.length, withCaseStudies: projects.filter(project => project.caseStudyUrls.length || project.technicalCaseStudyUrls.length).length, withDemos: projects.filter(project => project.demoUrls.length).length, rowsWithIssues: projects.filter(project => project.issues.length).length };
  console.log(JSON.stringify({ stage: "preview", ...report, excluded: ["Access", "Login", "Password", "unknown columns"] }));
  if (!projects.length || preview.warnings?.length) throw Error("Catalog preview has no projects or unresolved structural warnings; nothing was published.");
  if (!args.includes("--publish")) {
    console.log("Preview only: source configuration is registered, but no new mapping was published. Review the preview in Data Sources, then rerun with --publish.");
  } else {
    await call("/api/dashboard", { action: "publish", sourceId, mapping });
    await call("/api/dashboard", { action: "refresh", sourceId });
    catalog = await call("/api/project-catalog");
    const published = catalog.sources.find(item => item.sourceId === sourceId);
    if (!published?.published || published.error || published.count !== projects.length) throw Error("Catalog did not pass the published refresh check.");
    console.log(JSON.stringify({ stage: "published", ...report, sourceId, sourceErrors: catalog.sources.filter(item => item.error).length }));
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Catalog setup failed."); process.exitCode = 1;
}
