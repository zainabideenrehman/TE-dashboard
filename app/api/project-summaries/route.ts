import { NextRequest, NextResponse } from "next/server";
import { authorized, dashboardOrigin, validOrigin } from "@/lib/auth";
import { listProjectSummaries, prepareProjectSummary, ProjectSummaryConflict, readProjectSummary, saveProjectSummary } from "@/lib/project-summary-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const fail = (error: unknown) => NextResponse.json({ error: error instanceof Error ? error.message : "Project proof cards could not be loaded." }, { status: error instanceof ProjectSummaryConflict ? 409 : 400, headers });
function guard(request: NextRequest, write = false) {
  if (!authorized(request)) return NextResponse.json({ error: "Please sign in." }, { status: 401, headers });
  try { dashboardOrigin(request); } catch { return NextResponse.json({ error: "Unrecognized dashboard host." }, { status: 403, headers }); }
  // Same-origin GETs normally omit Origin. Reject explicit cross-origin reads
  // and browser cross-site fetches; writes always require an exact Origin.
  if ((write || request.headers.has("origin")) && !validOrigin(request) || request.headers.get("sec-fetch-site") === "cross-site") return NextResponse.json({ error: "Same-origin request required." }, { status: 403, headers });
}
export async function GET(request: NextRequest) {
  const denied = guard(request); if (denied) return denied;
  try {
    if ([...request.nextUrl.searchParams.keys()].some(key => key !== "projectId") || request.nextUrl.searchParams.getAll("projectId").length > 1) throw Error("Only one approved projectId can be requested.");
    const id = request.nextUrl.searchParams.get("projectId");
    return NextResponse.json(id === null ? await listProjectSummaries() : await readProjectSummary(id), { headers });
  } catch (error) { return fail(error); }
}
export async function POST(request: NextRequest) {
  const denied = guard(request, true); if (denied) return denied;
  try {
    const raw = await request.text(); if (raw.length > 24_000) throw Error("Proof card request is too large.");
    const body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw Error("Invalid proof card request.");
    const allowed = body.action === "prepare" ? ["action", "projectId", "baseRevision"] : ["action", "projectId", "baseRevision", "content", "status"];
    if (Object.keys(body).some(key => !allowed.includes(key))) throw Error("Only an approved project ID and proof card edits may be submitted.");
    if (body.action === "prepare") return NextResponse.json(await prepareProjectSummary(body.projectId, body.baseRevision), { headers });
    if (body.action === "save") return NextResponse.json(await saveProjectSummary(body.projectId, body.baseRevision, body.content, body.status), { headers });
    throw Error("Choose prepare or save.");
  } catch (error) { return fail(error); }
}
