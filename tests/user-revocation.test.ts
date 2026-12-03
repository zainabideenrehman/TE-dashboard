import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, scryptSync } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { NextRequest } from "next/server";
import { createSession } from "../lib/auth";
import { readUsers, resetUserPassword, updateUser } from "../lib/user-store";
import { POST as addUser } from "../app/api/users/route";

test("an administrator revoked while a JSON upload is in flight cannot create another account", async () => {
  const environment = { ...process.env }, repository = process.cwd();
  await mkdir(path.join(repository, ".data"), { recursive: true });
  const directory = await mkdtemp(path.join(repository, ".data", "revocation-test-"));
  try {
    process.chdir(directory);
    const salt = "a".repeat(32), hash = scryptSync("synthetic starting password", salt, 64).toString("hex");
    process.env.DASHBOARD_USERS_JSON = JSON.stringify(["actor", "other"].map(name => ({ email: `${name}@example.test`, salt, hash })));
    process.env.DASHBOARD_SESSION_SECRET = "synthetic-revocation-secret-".repeat(3);
    process.env.REGISTRY_NAMESPACE = randomUUID();
    Reflect.set(process.env, "NODE_ENV", "production");
    delete process.env.VERCEL; delete process.env.K_SERVICE;
    for (const revoke of ["role", "password"] as const) {
      // Fresh namespace ensures both scenarios start with bootstrap accounts.
      process.env.REGISTRY_NAMESPACE = randomUUID();
      const [actor, other] = readUsers(), cookie = createSession(actor);
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({ start(value) { controller = value; } });
      const request = new NextRequest("http://127.0.0.1:3000/api/users", {
        method: "POST", headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000", "content-type": "application/json", cookie: `agency_session=${cookie}` },
        body, duplex: "half",
      } as NonNullable<ConstructorParameters<typeof NextRequest>[1]> & { duplex: "half" });
      const pending = addUser(request);
      await new Promise(resolve => setImmediate(resolve));
      if (revoke === "role") updateUser(actor.id, { version: actor.version, role: "hr" }, other.id);
      else resetUserPassword(actor.id, actor.version, other.id);
      controller.enqueue(new TextEncoder().encode(JSON.stringify({ email: "forbidden@example.test", name: "Forbidden", role: "admin" })));
      controller.close();
      const response = await pending;
      assert.equal(response.status, 401, revoke);
      assert.equal(readUsers().length, 2);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
    }
  } finally {
    process.chdir(repository);
    for (const key of Object.keys(process.env)) if (!(key in environment)) delete process.env[key];
    Object.assign(process.env, environment);
    await rm(directory, { recursive: true, force: true });
  }
});
