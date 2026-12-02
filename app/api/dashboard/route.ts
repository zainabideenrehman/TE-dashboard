import { NextRequest, NextResponse } from "next/server";
import { executeAction } from "@/lib/service";
import { readDashboardSnapshot, refreshDashboardSnapshot } from "@/lib/dashboard-cache";
import { authorized, sessionExpiresAt, dashboardOrigin as localOrigin } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
function failure(error: unknown) {
  return NextResponse.json(
    { error: error instanceof Error ? error.message : "Request failed." },
    { status: 400, headers },
  );
}
export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Please sign in." }, { status: 401, headers });
  try {
    localOrigin(req);
    const expires = sessionExpiresAt(req);
    return NextResponse.json({ ...await readDashboardSnapshot(), sessionExpiresAt: expires }, { headers });
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Please sign in." }, { status: 401, headers });
  try {
    const origin = req.headers.get("origin");
    if (!origin || origin !== localOrigin(req))
      throw Error("Same-origin request required.");
    if (!req.headers.get("content-type")?.startsWith("application/json"))
      throw Error("JSON request required.");
    const raw = await req.text();
    if (raw.length > 100000) throw Error("Request is too large.");
    const body: unknown = JSON.parse(raw);
    if (!body || Array.isArray(body) || typeof body !== "object")
      throw Error("Invalid request.");
    const action = (body as Record<string, unknown>).action;
    if (action === "refreshAll") {
      const force = (body as Record<string, unknown>).force;
      if (typeof force !== "boolean") throw Error("Choose automatic or forced refresh explicitly.");
      const expires = sessionExpiresAt(req);
      return NextResponse.json({ ...await refreshDashboardSnapshot(force), sessionExpiresAt: expires }, { headers });
    }
    if (process.env.VERCEL && action !== "refresh")
      throw Error("Hosted source configuration is read-only. Publish mapping changes from the reviewed local registry.");
    const result = await executeAction(body as Record<string, unknown>);
    const failed = result && typeof result === "object" && "error" in result;
    return NextResponse.json(result, { status: failed ? 400 : 200, headers });
  } catch (e) {
    return failure(e);
  }
}
