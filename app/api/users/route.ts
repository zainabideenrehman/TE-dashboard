import { NextRequest, NextResponse } from "next/server";
import { createUser, publicUser, readUsers, userStorageWritable } from "@/lib/user-store";
import { roleDefinitions } from "@/lib/user-roles";
import { privateHeaders, userAccess, userFailure, userJson } from "@/lib/user-api";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET(request: NextRequest) {
  try {
    const access = userAccess(request, "users");
    return NextResponse.json({ users: readUsers().map(publicUser), currentUserId: access.user?.id || "local-development", roles: roleDefinitions, readOnly: !userStorageWritable() }, { headers: privateHeaders });
  } catch (error) { return userFailure(error); }
}
export async function POST(request: NextRequest) {
  try { userAccess(request, "users"); return NextResponse.json(createUser(await userJson(request, ["email", "name", "role"])), { status: 201, headers: privateHeaders }); }
  catch (error) { return userFailure(error); }
}
