import { NextRequest, NextResponse } from "next/server";
import { removeUser, updateUser } from "@/lib/user-store";
import { privateHeaders, routeUserId, userAccess, userFailure, userJson, type UserRoute } from "@/lib/user-api";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function PATCH(request: NextRequest, context: UserRoute) {
  try {
    const access = userAccess(request, "users"), id = await routeUserId(context);
    return NextResponse.json(updateUser(id, await userJson(request, ["version", "name", "role", "active"]), access.user?.id || "local-development"), { headers: privateHeaders });
  } catch (error) { return userFailure(error); }
}
export async function DELETE(request: NextRequest, context: UserRoute) {
  try {
    const access = userAccess(request, "users"), id = await routeUserId(context);
    const body = await userJson(request, ["version"]);
    return NextResponse.json(removeUser(id, body.version, access.user?.id || "local-development"), { headers: privateHeaders });
  } catch (error) { return userFailure(error); }
}
