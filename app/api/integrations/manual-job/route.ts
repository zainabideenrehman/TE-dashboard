import { NextRequest, NextResponse } from "next/server";
import { authorized, authRequired, dashboardOrigin, validOrigin } from "@/lib/auth";
import { createManualJob } from "@/lib/manual-job-store";
import { ProposalWorkflowError } from "@/lib/proposal-routine";
import { WritingConflict } from "@/lib/writing-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "Please sign in." }, { status: 401, headers });
  if (authRequired() && !validOrigin(request)) return NextResponse.json({ error: "Same-origin request required." }, { status: 403, headers });
  try {
    dashboardOrigin(request);
    const raw = await request.text();
    if (raw.length > 5000) throw new ProposalWorkflowError("Manual job request is too large.");
    const body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ProposalWorkflowError("Enter a job title and Upwork URL.");
    return NextResponse.json(await createManualJob(body), { headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not create the manual job." }, { status: error instanceof WritingConflict ? 409 : error instanceof ProposalWorkflowError ? error.status : 400, headers });
  }
}
