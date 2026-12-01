import { NextResponse } from "next/server";
import { activeCliProcesses, deploymentDraining } from "@/lib/deployment-state";
import { activeProposalRuns } from "@/lib/proposal-execution";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Protected by the same dashboard session middleware as the other private APIs.
// No environment, job content, credentials or CLI session IDs are returned.
export async function GET() {
  return NextResponse.json({ revision: process.env.APP_REVISION || "development", draining: deploymentDraining(), activeCliProcesses: activeCliProcesses(), activeProposalRuns: activeProposalRuns() }, { headers: { "Cache-Control": "no-store" } });
}
