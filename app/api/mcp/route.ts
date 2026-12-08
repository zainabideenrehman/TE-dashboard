import { NextRequest, NextResponse } from "next/server";
import { readToken } from "../../../lib/mcp-oauth";
import { listRoutines, readRoutineFiles, safeProposalSegment, writeRoutineFiles } from "../../../lib/proposal-storage";
import { loadRoutine, requireRoutineJob, summarizeRoutine, updateRoutineJob, withRoutineLock } from "../../../lib/proposal-routine";
import { serializeProposalResult } from "../../../lib/proposal-workflow";
import { authRequired } from "../../../lib/auth";
import { readManualJobState } from "../../../lib/manual-job-state";
import { manualRoutinePrefix } from "../../../lib/manual-job";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const protocolVersion = "2025-06-18";
const tools = [
  { name: "list_proposal_routines", description: "List queued proposal routines from the repository workspace.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "read_proposal_routine", description: "Read one queued proposal routine and its job briefs.", inputSchema: { type: "object", required: ["routine"], properties: { routine: { type: "string" } }, additionalProperties: false } },
  { name: "write_proposal_result", description: "Write a GPT-reviewed proposal result into a routine folder. Human review remains required before submission.", inputSchema: { type: "object", required: ["routine", "jobFile", "proposal", "screeningAnswers", "researchNotes"], properties: { routine: { type: "string" }, jobFile: { type: "string" }, proposal: { type: "string" }, screeningAnswers: { type: "string" }, researchNotes: { type: "string" } }, additionalProperties: false } },
];

function authorized(request: NextRequest) {
  const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (bearer && readToken(bearer)) return true;
  if (!authRequired() && !process.env.MCP_BEARER_TOKEN) return true;
  const expected = process.env.MCP_BEARER_TOKEN;
  return !!expected && bearer === expected;
}
function jsonRpc(id: unknown, result: unknown) { return NextResponse.json({ jsonrpc: "2.0", id, result }); }
function errorRpc(id: unknown, code: number, message: string) { return NextResponse.json({ jsonrpc: "2.0", id, error: { code, message } }, { status: code === -32001 ? 401 : 400 }); }

async function callTool(name: string, args: Record<string, unknown>) {
  if (name === "list_proposal_routines") {
    const manual = await readManualJobState();
    const routines = (await listRoutines()).filter(routine => !routine.startsWith("manual-") || (manual && routine.startsWith(manualRoutinePrefix(manual.record.recordId))));
    const summaries = (await Promise.all(routines.map(async routine => summarizeRoutine(routine, await readRoutineFiles(routine))))).filter(summary => summary.jobs.some(job => !job.hasResult && ["queued", "failed"].includes(job.status)));
    const result = { routines: summaries.map(summary => summary.routine), summaries };
    return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
  }
  const routine = safeProposalSegment(args.routine);
  if (!routine) throw Error("A safe routine folder name is required.");
  if (name === "read_proposal_routine") {
    const { files: contents } = await loadRoutine(routine);
    return { content: [{ type: "text", text: JSON.stringify({ routine, files: contents }) }], structuredContent: { routine, files: contents } };
  }
  if (name === "write_proposal_result") {
    const jobFile = safeProposalSegment(args.jobFile);
    if (!jobFile || !jobFile.endsWith(".md")) throw Error("A safe Markdown job filename is required.");
    for (const field of ["proposal", "screeningAnswers", "researchNotes"]) if (typeof args[field] !== "string" || String(args[field]).length > 160_000) throw Error("Proposal sections must be text of at most 160,000 characters.");
    return withRoutineLock(routine, async () => {
      const { files, summary } = await loadRoutine(routine);
      const job = requireRoutineJob(summary, jobFile);
      if (job.hasResult) throw Error("This job already has a saved proposal. Review or edit it in the dashboard; existing drafts are never overwritten by the writer.");
      const output = serializeProposalResult({ proposal: String(args.proposal), screeningAnswers: String(args.screeningAnswers), researchNotes: String(args.researchNotes) });
      await writeRoutineFiles(routine, [{ name: job.resultFile, content: output }]);
      await updateRoutineJob(routine, files, jobFile, { status: "draft", hasResult: true, error: undefined, updatedAt: new Date().toISOString() });
      return { content: [{ type: "text", text: `Saved ${job.resultFile} for human review.` }], structuredContent: { file: job.resultFile, reviewRequired: true } };
    });
  }
  throw Error("Unknown MCP tool.");
}

export async function GET() {
  return NextResponse.json({ name: "Agency Command Center Proposal MCP", endpoint: "/api/mcp", protocol: "streamable-http", protocolVersion, tools: tools.map((tool) => tool.name), oauthConfigured: !!process.env.MCP_OAUTH_ISSUER });
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return errorRpc(null, -32001, "MCP OAuth is not configured for this deployment.");
  try {
    const message = await request.json() as { id?: unknown; method?: string; params?: Record<string, unknown> };
    if (message.method === "notifications/initialized") return new NextResponse(null, { status: 202 });
    if (message.method === "initialize") return jsonRpc(message.id, { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "agency-command-center-proposal-mcp", version: "0.1.0" } });
    if (message.method === "tools/list") return jsonRpc(message.id, { tools });
    if (message.method === "tools/call") {
      const params = message.params || {};
      return jsonRpc(message.id, await callTool(String(params.name || ""), (params.arguments || {}) as Record<string, unknown>));
    }
    return errorRpc(message.id, -32601, "Method not found.");
  } catch (error) {
    return errorRpc(null, -32602, error instanceof Error ? error.message : "Invalid MCP request.");
  }
}
