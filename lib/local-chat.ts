import "server-only";
import Database from "better-sqlite3";
import { mkdir } from "node:fs/promises";
import path from "node:path";

export type ChatModel = "claude" | "chatgpt";
export type ChatRole = "user" | "assistant";
export type Conversation = { id: string; title: string; model: ChatModel; cliSessionId: string | null; createdAt: string; updatedAt: string };
export type ChatMessage = { id: number; conversationId: string; role: ChatRole; content: string; createdAt: string };

const databasePath = path.resolve(process.env.CHAT_DB_PATH || path.join(process.cwd(), ".data", "chat.sqlite"));
let database: Database.Database | undefined;

export function localChatEnabled() { return process.env.VERCEL !== "1" && process.env.LOCAL_CLI_CHAT_ENABLED !== "false"; }
function db() {
  if (!database) {
    database = new Database(databasePath);
    database.pragma("journal_mode = WAL");
    database.exec(`CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, title TEXT NOT NULL, model TEXT NOT NULL CHECK (model IN ('claude', 'chatgpt')), cli_session_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK (role IN ('user', 'assistant')), content TEXT NOT NULL, created_at TEXT NOT NULL); CREATE INDEX IF NOT EXISTS messages_conversation_idx ON messages(conversation_id, id);`);
  }
  return database;
}
export async function ensureChatDirectory() { await mkdir(path.dirname(databasePath), { recursive: true, mode: 0o700 }); await mkdir(path.resolve(process.env.LOCAL_CHAT_WORKSPACES || path.join(process.cwd(), "workspaces")), { recursive: true, mode: 0o700 }); }
export async function ensureConversationWorkspace(id: string) { await mkdir(path.join(path.resolve(process.env.LOCAL_CHAT_WORKSPACES || path.join(process.cwd(), "workspaces")), id), { recursive: true, mode: 0o700 }); }
function mapConversation(row: Record<string, unknown>): Conversation { return { id: String(row.id), title: String(row.title), model: row.model as ChatModel, cliSessionId: row.cli_session_id ? String(row.cli_session_id) : null, createdAt: String(row.created_at), updatedAt: String(row.updated_at) }; }
function mapMessage(row: Record<string, unknown>): ChatMessage { return { id: Number(row.id), conversationId: String(row.conversation_id), role: row.role as ChatRole, content: String(row.content), createdAt: String(row.created_at) }; }
export function listConversations() { return db().prepare("SELECT * FROM conversations ORDER BY updated_at DESC").all().map(row => mapConversation(row as Record<string, unknown>)); }
export function getConversation(id: string) { const row = db().prepare("SELECT * FROM conversations WHERE id = ?").get(id) as Record<string, unknown> | undefined; if (!row) return undefined; return { conversation: mapConversation(row), messages: db().prepare("SELECT * FROM messages WHERE conversation_id = ? ORDER BY id").all(id).map(item => mapMessage(item as Record<string, unknown>)) }; }
export function createConversation(model: ChatModel, title = "New conversation") { const id = crypto.randomUUID(); const now = new Date().toISOString(); db().prepare("INSERT INTO conversations (id, title, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(id, title.slice(0, 120) || "New conversation", model, now, now); return getConversation(id)!.conversation; }
export function addMessage(conversationId: string, role: ChatRole, content: string) { const now = new Date().toISOString(); const result = db().prepare("INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?, ?, ?, ?)").run(conversationId, role, content, now); db().prepare("UPDATE conversations SET updated_at = ?, title = CASE WHEN title = 'New conversation' AND ? = 'user' THEN substr(?, 1, 120) ELSE title END WHERE id = ?").run(now, role, content, conversationId); return Number(result.lastInsertRowid); }
export function setCliSession(conversationId: string, sessionId: string) { db().prepare("UPDATE conversations SET cli_session_id = ?, updated_at = ? WHERE id = ?").run(sessionId, new Date().toISOString(), conversationId); }
export function updateMessage(id: number, content: string) { db().prepare("UPDATE messages SET content = ? WHERE id = ?").run(content, id); }
export function deleteConversation(id: string) { db().prepare("DELETE FROM conversations WHERE id = ?").run(id); }
