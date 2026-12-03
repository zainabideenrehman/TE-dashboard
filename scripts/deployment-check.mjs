import http from "node:http";
import { dashboardSessionCookie } from "./dashboard-session.mjs";

// Run from the running image inside this application's container by the Git
// deployer, so the probe uses that image's authentication contract and helper.
// Dashboard authentication is short-lived and in memory. CLI auth is not read.
try {
  const origin = new URL(process.env.DASHBOARD_ORIGIN);
  if (origin.protocol !== "https:") throw Error("Runtime HTTPS origin is not configured.");
  const cookie = dashboardSessionCookie({ ttlSeconds: 60 });
  const response = await new Promise((resolve, reject) => {
    const request = http.get({ host: "127.0.0.1", port: 3000, path: "/api/internal/deployment", headers: { host: origin.host, cookie }, timeout: 15_000 }, res => {
      let data = "";
      res.on("data", chunk => { data += chunk; if (data.length > 20_000) res.destroy(Error("Unexpected deployment response.")); });
      res.on("end", () => resolve({ status: res.statusCode, data })); res.on("error", reject);
    });
    request.on("timeout", () => request.destroy(Error("Deployment check timed out."))); request.on("error", reject);
  });
  if (response.status === 404 && process.argv.includes("--allow-legacy")) {
    console.log("Legacy migration: private deployment status is not available yet.");
  } else {
    if (response.status !== 200) throw Error(`Deployment status returned ${response.status}.`);
    const status = JSON.parse(response.data);
    if (!Number.isInteger(status.activeCliProcesses) || !Number.isInteger(status.activeProposalRuns)) throw Error("Invalid deployment status.");
    if (process.argv.includes("--drained") && status.draining !== true) throw Error("Deployment drain is not active.");
    console.log(JSON.stringify(status));
    if (status.activeCliProcesses > 0 || status.activeProposalRuns > 0) process.exitCode = 75;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Deployment status check failed."); process.exitCode = 1;
}
