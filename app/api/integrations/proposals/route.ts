import { NextRequest, NextResponse } from "next/server";
import { createProposalRoutine, ProposalWorkflowError } from "@/lib/proposal-routine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || !body.record || !["ZAIN", "HASSAN"].includes(body.profile)) return NextResponse.json({ error: "A relevant job and submission profile are required." }, { status: 400 });
    // Compatibility endpoint: job preparation uses the same profile/job-bound
    // workflow. AI execution belongs to the local CLI runner or hosted MCP.
    return NextResponse.json({ ...await createProposalRoutine([body.record], body.profile), workspace: "/bd/upwork?view=apply" }, { status: 202 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Proposal preparation failed." }, { status: error instanceof ProposalWorkflowError ? error.status : 400 });
  }
}
