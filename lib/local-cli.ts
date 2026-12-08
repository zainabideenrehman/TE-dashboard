import "server-only";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import path from "node:path";
import type { ChatMessage, ChatModel, Conversation } from "./local-chat";
import { beginCliProcess } from "./deployment-state";
export type CliStatus = { model: ChatModel; installed: boolean; loggedIn: boolean; detail: string; fix: string };
export type CliOptions = { codex?: { model: string; reasoningEffort: "low" | "medium" | "high" | "xhigh" | "max" | "ultra" } };
const workspaces = () => path.resolve(process.env.LOCAL_CHAT_WORKSPACES || path.join(process.cwd(), "workspaces"));
const binary = (model: ChatModel) => model === "claude" ? (process.env.CLAUDE_BIN || "claude") : (process.env.CODEX_BIN || "codex");
export function cliEnvironment(source: Record<string, string | undefined> = process.env): NodeJS.ProcessEnv {
  const allowed = new Set(["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "TMP", "TEMP", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "COLORTERM", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "CODEX_HOME", "CLAUDE_CONFIG_DIR", "CODEX_CA_CERTIFICATE", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS", "HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "all_proxy", "no_proxy"]);
  return { NODE_ENV: process.env.NODE_ENV || "production", ...Object.fromEntries(Object.entries(source).filter(([name, value]) => allowed.has(name) && typeof value === "string")) };
}
function loginCommand(model: ChatModel) { return model === "claude" ? "claude login" : "npm install -g @openai/codex@latest && codex login"; }
function runStatus(command: string, args: string[], model: ChatModel): Promise<CliStatus> { return new Promise(resolve => { const child = spawn(command, args, { cwd: process.cwd(), env: cliEnvironment(), stdio: ["ignore", "pipe", "pipe"] }); let output = ""; const timer = setTimeout(() => { child.kill("SIGTERM"); resolve({ model, installed: true, loggedIn: false, detail: "Status check timed out.", fix: loginCommand(model) }); }, 7000); child.stdout.on("data", chunk => { output += String(chunk); }); child.stderr.on("data", chunk => { output += String(chunk); }); child.on("error", error => { clearTimeout(timer); resolve({ model, installed: false, loggedIn: false, detail: error.message, fix: model === "claude" ? "Install Claude Code, then run: claude login" : loginCommand(model) }); }); child.on("close", code => { clearTimeout(timer); const detail = output.trim().split("\n").slice(-2).join(" ") || (code === 0 ? "Ready" : "Command failed."); let loggedIn = code === 0; if (model === "claude") { try { loggedIn = JSON.parse(output).loggedIn === true; } catch { loggedIn = false; } } resolve({ model, installed: true, loggedIn, detail, fix: loggedIn ? "" : loginCommand(model) }); }); }); }
export function getCliStatuses() { return Promise.all([runStatus(binary("claude"), ["auth", "status"], "claude"), runStatus(binary("chatgpt"), ["login", "status"], "chatgpt")]); }
export function formatCliPrompt(messages: Pick<ChatMessage, "role" | "content">[]) { return messages.map(message => `${message.role === "user" ? "User" : "Assistant"}: ${message.content}`).join("\n\n") + "\n\nAssistant:"; }
export function buildCli(model: ChatModel, conversation: Conversation, messages: ChatMessage[], options: CliOptions = {}) {
  const prompt = formatCliPrompt(messages);
  const cwd = path.join(workspaces(), conversation.id);
  if (model === "claude") {
    const args = ["-p", prompt, "--output-format", "stream-json", "--verbose", "--permission-mode", "plan"];
    if (process.env.LOCAL_CLAUDE_ALLOW_TOOLS !== "true") args.push("--tools", "");
    if (conversation.cliSessionId) args.push("--resume", conversation.cliSessionId);
    return { command: binary(model), args, cwd };
  }
  const args = ["exec", "--json", "--sandbox", "read-only", "--skip-git-repo-check"];
  if (conversation.cliSessionId) args.push("resume", conversation.cliSessionId);
  // Both exec and exec resume accept these overrides. Pass them on every turn
  // so an existing session cannot retain an older model/reasoning selection.
  if (options.codex) args.push("--model", options.codex.model, "--config", `model_reasoning_effort="${options.codex.reasoningEffort}"`);
  args.push(prompt);
  return { command: binary(model), args, cwd };
}
export function spawnCli(model: ChatModel, conversation: Conversation, messages: ChatMessage[], options: CliOptions = {}) {
  const done = beginCliProcess();
  try {
    const spec = buildCli(model, conversation, messages, options);
    const child = spawn(spec.command, spec.args, { cwd: spec.cwd, env: cliEnvironment(), stdio: ["ignore", "pipe", "pipe"] });
    child.once("close", done); child.once("error", done);
    return { child, spec };
  } catch (error) { done(); throw error; }
}
function asRecord(value: unknown): Record<string, unknown> | undefined { return value && typeof value === "object" ? value as Record<string, unknown> : undefined; }
function findSession(value: unknown): string | undefined { const record = asRecord(value); if (!record) return undefined; for (const key of ["session_id", "sessionId", "thread_id", "conversation_id", "conversationId"]) if (typeof record[key] === "string") return record[key] as string; for (const child of Object.values(record)) { const found = findSession(child); if (found) return found; } return undefined; }
function eventText(value: unknown): { text?: string; full: boolean; sessionId?: string } { const record = asRecord(value); if (!record) return { full: false }; const sessionId = findSession(record); const delta = asRecord(record.delta); if (typeof delta?.text === "string") return { text: delta.text, full: false, sessionId }; const item = asRecord(record.item); if (item?.type === "agent_message" && typeof item.text === "string") return { text: item.text, full: true, sessionId }; if (record.type === "content_block_delta" && typeof record.text === "string") return { text: record.text, full: false, sessionId }; const message = asRecord(record.message); const content = message?.content ?? record.content; if (Array.isArray(content)) { const text = content.map(part => asRecord(part)?.text).filter((part): part is string => typeof part === "string").join(""); if (text) return { text, full: true, sessionId }; } if (typeof record.text === "string" && ["result", "assistant", "message", "response"].includes(String(record.type))) return { text: record.text, full: true, sessionId }; return { full: false, sessionId }; }
export async function readJsonLines(child: { stdout: Readable }, onText: (text: string) => void, onSession: (sessionId: string) => void, onRawError: (text: string) => void) { let fullText = ""; const lines = createInterface({ input: child.stdout }); for await (const line of lines) { if (!line.trim()) continue; try { const parsed = eventText(JSON.parse(line)); if (parsed.sessionId) onSession(parsed.sessionId); if (!parsed.text) continue; if (parsed.full) { const delta = parsed.text.startsWith(fullText) ? parsed.text.slice(fullText.length) : parsed.text; fullText = parsed.text; if (delta) onText(delta); } else { fullText += parsed.text; onText(parsed.text); } } catch { onRawError(line); } } }
