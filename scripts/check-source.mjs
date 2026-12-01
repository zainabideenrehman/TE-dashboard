import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export function sourceProblems(file, content) {
  const problems = [];
  const name = file.replaceAll("\\", "/");
  if (/(^|\/)(?:\.data|key|keys|workspaces|\.codex|\.agents|node_modules|\.next)\//.test(name)
    || /(^|\/)\.env(?:\..*)?$/.test(name) && path.basename(name) !== ".env.example"
    || /(?:service-account[^/]*\.json|dashboard-accounts\.json|(?:^|\/)(?:auth|credentials)\.json|\.(?:pem|key|p12|pfx))$/i.test(name)) problems.push("private/runtime file");
  if (/-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----[\s\S]{30}/.test(content)) problems.push("private key material");
  if (/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-(?:proj-|ant-api\d+-)?[A-Za-z0-9_-]{30,}|AIza[0-9A-Za-z_-]{35})\b/.test(content)) problems.push("credential-like token");
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const staged = process.argv.includes("--staged");
  const files = execFileSync("git", staged ? ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"] : ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { maxBuffer: 16 * 1024 * 1024 }).toString().split("\0").filter(Boolean);
  const failures = [];
  for (const file of new Set(files)) {
    try {
      const problems = sourceProblems(file, readFileSync(file, "utf8"));
      if (problems.length) failures.push(`${file}: ${problems.join(", ")}`);
    } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  if (failures.length) {
    // Never print matching values, only paths and problem categories.
    console.error(failures.join("\n")); process.exitCode = 1;
  } else console.log(`Source safety check passed (${new Set(files).size} ${staged ? "staged" : "candidate"} paths). This is a pattern check, not a guarantee that all sensitive data can be detected.`);
}
