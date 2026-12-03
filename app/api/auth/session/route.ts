import { NextRequest, NextResponse } from "next/server";
import { requestAccess } from "@/lib/auth";
import { privateHeaders } from "@/lib/user-api";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET(request: NextRequest) {
  const access = requestAccess(request);
  return access ? NextResponse.json({ access }, { headers: privateHeaders }) : NextResponse.json({ error: "Please sign in." }, { status: 401, headers: privateHeaders });
}
