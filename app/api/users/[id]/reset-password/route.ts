import { NextRequest, NextResponse } from "next/server";
import { resetUserPassword } from "@/lib/user-store";
import { privateHeaders, routeUserId, userAccess, userFailure, userJson, type UserRoute } from "@/lib/user-api";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: NextRequest, context: UserRoute) {
  try {
    const access = userAccess(request, "users"), id = await routeUserId(context);
    const body = await userJson(request, ["version"]);
    return NextResponse.json(resetUserPassword(id, body.version, access.user?.id || "local-development"), { headers: privateHeaders });
  } catch (error) { return userFailure(error); }
}
