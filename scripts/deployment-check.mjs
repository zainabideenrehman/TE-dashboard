import { createHmac, randomBytes } from "node:crypto";
import http from "node:http";

// Piped into Node inside this application's container by the Git deployer.
// Dashboard authentication is short-lived and in memory. CLI auth is not read.
try {
  const origin = new URL(process.env.DASHBOARD_ORIGIN);
  const [account] = JSON.parse(process.env.DASHBOARD_USERS_JSON);
  const secret = process.env.DASHBOARD_SESSION_SECRET;
  if (origin.protocol !== "https:" || !account?.hash || !secret || secret.length < 32) throw Error("Runtime authentication is not configured.");
  const sign = value => createHmac("sha256", secret).update(value).digest("base64url");
  const body = Buffer.from(JSON.stringify({ email: account.email, revision: sign(account.hash), exp: Date.now() + 60_000, nonce: randomBytes(16).toString("hex") })).toString("base64url");
  const response = await new Promise((resolve, reject) => {
    const request = http.get({ host: "127.0.0.1", port: 3000, path: "/api/internal/deployment", headers: { host: origin.host, cookie: `agency_session=${body}.${sign(body)}` }, timeout: 15_000 }, res => {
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
