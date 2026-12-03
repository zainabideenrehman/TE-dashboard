import { NextRequest, NextResponse } from "next/server";
import { executeAction } from "@/lib/service";
import { readDashboardSnapshot, refreshDashboardSnapshot } from "@/lib/dashboard-cache";
import { authorized, requestAccess, sessionExpiresAt, dashboardOrigin as localOrigin } from "@/lib/auth";
import { permittedSourceTypes, scopedDashboard } from "@/lib/dashboard-access";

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
    const snapshot = await readDashboardSnapshot(), access = requestAccess(req);
    if (!access) return NextResponse.json({ error: "Please sign in again." }, { status: 401, headers });
    return NextResponse.json(scopedDashboard({ ...snapshot, sessionExpiresAt: sessionExpiresAt(req) }, access), { headers });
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
    if (!authorized(req)) return NextResponse.json({ error: "Your access changed. Please sign in again." }, { status: 403, headers });
    if (raw.length > 100000) throw Error("Request is too large.");
    const body: unknown = JSON.parse(raw);
    if (!body || Array.isArray(body) || typeof body !== "object")
      throw Error("Invalid request.");
    const action = (body as Record<string, unknown>).action;
    const access = requestAccess(req)!;
    const allowedTypes = permittedSourceTypes(access);
    if (action === "refreshAll") {
      const force = (body as Record<string, unknown>).force;
      if (typeof force !== "boolean") throw Error("Choose automatic or forced refresh explicitly.");
      const snapshot = await refreshDashboardSnapshot(force, undefined, allowedTypes), currentAccess = requestAccess(req);
      if (!currentAccess) return NextResponse.json({ error: "Please sign in again." }, { status: 401, headers });
      return NextResponse.json(scopedDashboard({ ...snapshot, sessionExpiresAt: sessionExpiresAt(req) }, currentAccess), { headers });
    }
    if (access.role !== "admin") {
      if (action !== "refresh") return NextResponse.json({ error: "Only admins can manage source configuration." }, { status: 403, headers });
      const snapshot = await readDashboardSnapshot();
      const source = snapshot.sources.find(source => source.sourceId === (body as Record<string, unknown>).sourceId);
      if (!source || !allowedTypes?.includes(source.dataType)) return NextResponse.json({ error: "Your role cannot access this source." }, { status: 403, headers });
      await executeAction(body as Record<string, unknown>);
      const refreshed = await readDashboardSnapshot(), currentAccess = requestAccess(req);
      if (!currentAccess) return NextResponse.json({ error: "Please sign in again." }, { status: 401, headers });
      return NextResponse.json(scopedDashboard(refreshed, currentAccess), { headers });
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
