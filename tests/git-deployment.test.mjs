import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, symlink, readlink, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const commit = "a".repeat(40);
const updater = path.resolve("deploy/vps/update.sh");
// Synthetic Git/Docker executables. No network, real container or live state is
// involved. Test filesystem writes stay inside the unique temporary fixture.
const command = `#!${process.execPath}
const fs = require('node:fs'), p = require('node:path');
const args = process.argv.slice(2), name = p.basename(process.argv[1]), root = process.env.TE_DASHBOARD_ROOT;
const event = value => fs.appendFileSync(p.join(root, 'events'), value + '\\n');
const commit = 'a'.repeat(40);
if (name === 'flock') process.exit(0);
if (name === 'readlink') { console.log(fs.realpathSync(args.at(-1))); process.exit(0); }
if (name === 'ln') { const target = args.at(-2), link = args.at(-1); try { fs.unlinkSync(link); } catch {} fs.symlinkSync(target, link); process.exit(0); }
if (name === 'git') {
  const op = args[2];
  if (op === 'branch') console.log('feature/integrations-apply-workflow');
  else if (op === 'status' && process.env.FAKE_DIRTY) console.log(' M private-user-edit');
  else if (op === 'rev-parse') console.log(commit);
  else if (op === 'pull') event('pull ' + args.slice(3).join(' '));
  else if (op === 'worktree') { const dir = args.at(-2); fs.mkdirSync(p.join(dir, 'scripts'), {recursive:true}); fs.mkdirSync(p.join(dir, 'deploy/vps'), {recursive:true}); fs.writeFileSync(p.join(dir, 'scripts/deployment-check.mjs'), '// synthetic'); fs.writeFileSync(p.join(dir, 'scripts/check-source.mjs'), '// synthetic source check'); fs.writeFileSync(p.join(dir, 'deploy/vps/compose.yaml'), '# synthetic'); event('worktree'); }
  process.exit(0);
}
if (name === 'docker') {
  if (args[0] === 'inspect') { console.log(args.includes('{{.Image}}') ? 'sha256:previous' : commit); process.exit(0); }
  if (args[0] === 'image') { event('rollback-tag'); process.exit(0); }
  if (args[0] === 'top') { if (process.env.FAKE_TOP_FAIL || args.at(-1) !== 'pid,comm') process.exit(1); console.log('PID COMMAND\\n123 next-server'); process.exit(0); }
  if (args[0] === 'compose') {
    if (args.includes('build')) { event('build'); process.exit(process.env.FAKE_BUILD_FAIL ? 1 : 0); }
    if (args.includes('up')) { const rollback = process.env.TE_DASHBOARD_IMAGE.includes('rollback-'); event(rollback ? 'rollback' : 'replace'); process.exit(!rollback && process.env.FAKE_START_FAIL ? 1 : 0); }
  }
  if (args[0] === 'exec') {
    if (args.includes('scripts/vps-smoke.mjs')) { event('smoke'); process.exit(process.env.FAKE_SMOKE_FAIL ? 1 : 0); }
    if (!args.includes('scripts/deployment-check.mjs') || args.includes('--input-type=module')) process.exit(1);
    event('drain-check'); process.exit(process.env.FAKE_BUSY ? 75 : 0);
  }
  process.exit(0);
}
process.exit(1);
`;

async function fixture(overrides = {}, deployed = false) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "te-git-deploy-")));
  for (const folder of ["repository/.git", "shared/data", "releases/previous/deploy/vps", "bin"]) await mkdir(path.join(root, folder), { recursive: true });
  await writeFile(path.join(root, "releases/previous/deploy/vps/compose.yaml"), "# synthetic");
  await symlink(path.join(root, "releases/previous"), path.join(root, "current"));
  for (const name of ["git", "docker", "flock", "readlink", "ln"]) await writeFile(path.join(root, "bin", name), command, { mode: 0o700 });
  if (deployed) await writeFile(path.join(root, "shared/deployed-commit"), commit);
  const run = () => spawnSync("bash", [updater], { env: { ...process.env, TE_DASHBOARD_ROOT: root, PATH: `${root}/bin:${process.env.PATH}`, ...overrides }, encoding: "utf8" });
  return { root, run, events: async () => (await readFile(path.join(root, "events"), "utf8").catch(() => "")).trim().split("\n"), clean: () => rm(root, { recursive: true, force: true }) };
}

test("Git deploy fast-forwards, tests/builds before replacement and records exact commit", async () => {
  const f = await fixture();
  try {
    const result = f.run(); assert.equal(result.status, 0, result.stderr);
    const events = await f.events();
    assert.ok(events[0].startsWith("pull --ff-only --no-rebase"));
    assert.ok(events.indexOf("build") < events.indexOf("replace"));
    assert.ok(events.indexOf("drain-check") < events.indexOf("replace"));
    assert.ok(events.indexOf("replace") < events.indexOf("smoke"));
    assert.equal(await readFile(path.join(f.root, "shared/deployed-commit"), "utf8"), `${commit}\n`);
    assert.equal(await readlink(path.join(f.root, "current")), path.join(f.root, `releases/git-${commit}`));
    await assert.rejects(readFile(path.join(f.root, "shared/data/deployment-drain")), /ENOENT/);
  } finally { await f.clean(); }
});

test("unchanged commit is a no-op; local changes are never overwritten", async () => {
  for (const options of [{ deployed: true }, { dirty: true }]) {
    const f = await fixture(options.dirty ? { FAKE_DIRTY: "1" } : {}, options.deployed);
    try { const result = f.run(); assert.equal(result.status, options.dirty ? 1 : 0); assert.ok(!(await f.events()).includes("build")); }
    finally { await f.clean(); }
  }
});

test("exclusive next invocation clears a stale drain left by a killed updater", async () => {
  const f = await fixture({}, true);
  try {
    await writeFile(path.join(f.root, "shared/data/deployment-drain"), "stale");
    const result = f.run(); assert.equal(result.status, 0, result.stderr);
    await assert.rejects(readFile(path.join(f.root, "shared/data/deployment-drain")), /ENOENT/);
    assert.ok(!(await f.events()).includes("build"));
  } finally { await f.clean(); }
});

test("active AI writer defers replacement and removes the temporary drain", async () => {
  const f = await fixture({ FAKE_BUSY: "1" });
  try {
    const result = f.run(); assert.equal(result.status, 0, result.stderr);
    assert.ok(!(await f.events()).includes("replace"));
    await assert.rejects(readFile(path.join(f.root, "shared/failed-commit")), /ENOENT/);
    await assert.rejects(readFile(path.join(f.root, "shared/data/deployment-drain")), /ENOENT/);
  } finally { await f.clean(); }
});

test("failed build or process inspection keeps app; failed startup or smoke rolls back only this app", async () => {
  for (const failure of ["FAKE_BUILD_FAIL", "FAKE_TOP_FAIL", "FAKE_START_FAIL", "FAKE_SMOKE_FAIL"]) {
    const f = await fixture({ [failure]: "1" });
    try {
      assert.notEqual(f.run().status, 0);
      const events = await f.events();
      assert.equal(events.includes("rollback"), ["FAKE_START_FAIL", "FAKE_SMOKE_FAIL"].includes(failure));
      assert.equal(await readlink(path.join(f.root, "current")), path.join(f.root, "releases/previous"));
      assert.equal(await readFile(path.join(f.root, "shared/failed-commit"), "utf8"), `${commit}\n`);
      const count = events.length;
      assert.equal(f.run().status, 0); // Same failed SHA is not retried forever.
      assert.equal((await f.events()).length, count + 1);
      await assert.rejects(readFile(path.join(f.root, "shared/data/deployment-drain")), /ENOENT/);
    } finally { await f.clean(); }
  }
});
