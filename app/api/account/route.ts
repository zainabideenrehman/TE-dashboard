import { NextRequest, NextResponse } from "next/server";
import { updateUser, UserError, userStorageWritable } from "@/lib/user-store";
import { privateHeaders, userAccess, userFailure, userJson } from "@/lib/user-api";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET(request: NextRequest) {
  try {
    const access = userAccess(request);
    return NextResponse.json({ user: access.user, readOnly: !userStorageWritable(), localDevelopment: access.localDevelopment }, { headers: privateHeaders });
  } catch (error) { return userFailure(error); }
}
export async function PATCH(request: NextRequest) {
  try {
    const access = userAccess(request);
    if (!access.user) throw new UserError("Sign in to edit your personal account.", 401);
    const body = await userJson(request, ["version", "name"]);
    const result = updateUser(access.user.id, body, access.user.id);
    return NextResponse.json({ ...result, readOnly: !userStorageWritable() }, { headers: privateHeaders });
  } catch (error) { return userFailure(error); }
}
