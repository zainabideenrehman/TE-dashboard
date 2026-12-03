import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { loopbackCheck } from "../scripts/loopback-check.mjs";

test("VPS smoke transport preserves the production Host/Origin and explicit force-refresh body", async () => {
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", chunk => { body += chunk; });
    request.on("end", () => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ host: request.headers.host, origin: request.headers.origin, method: request.method, body: JSON.parse(body) }));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const base = new URL(`http://127.0.0.1:${server.address().port}`);
    const response = await loopbackCheck(base, "/api/dashboard", { method: "POST", headers: { host: "dashboard.example.com:8443", origin: "https://dashboard.example.com:8443", "content-type": "application/json" }, body: JSON.stringify({ action: "refreshAll", force: true }) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { host: "dashboard.example.com:8443", origin: "https://dashboard.example.com:8443", method: "POST", body: { action: "refreshAll", force: true } });
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test("smoke transport cannot follow an absolute external route or target a public host", () => {
  assert.throws(() => loopbackCheck(new URL("http://127.0.0.1:3000"), "https://example.com/private"), /loopback/);
  assert.throws(() => loopbackCheck(new URL("https://example.com"), "/api/dashboard"), /loopback/);
});

test("smoke transport frames JSON bodies for every account mutation method", async () => {
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", chunk => { body += chunk; });
    request.on("end", () => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ body, length: request.headers["content-length"] }));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const base = new URL(`http://127.0.0.1:${server.address().port}`);
    const body = JSON.stringify({ name: "Synthetic \u00e9 account" });
    for (const method of ["POST", "PATCH", "DELETE"]) {
      const response = await loopbackCheck(base, "/api/users/synthetic", { method, body });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { body, length: String(Buffer.byteLength(body)) }, method);
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
});
