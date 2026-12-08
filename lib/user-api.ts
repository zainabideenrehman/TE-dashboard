import { NextRequest, NextResponse } from "next/server";
import { requestAccess, validOrigin } from "./auth";
import { hasPermission, passwordChangeRoute, routeAllowed, type Permission, type WorkspaceAccess } from "./user-roles";
import { UserError } from "./user-store";

export const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
export function userFailure(error: unknown) {
  return NextResponse.json({ error: error instanceof UserError ? error.message : "The account request could not be completed. No credentials were returned." }, { status: error instanceof UserError ? error.status : 503, headers: privateHeaders });
}
export function userAccess(request: NextRequest, permission?: Permission): WorkspaceAccess {
  const access = requestAccess(request);
  if (!access) throw new UserError("Please sign in.", 401);
  if (access.user?.requirePasswordChange && !passwordChangeRoute(request.nextUrl.pathname, request.method)) throw new UserError("Change your temporary password in Account settings first.", 403);
  if (permission && !hasPermission(access.role, permission)) throw new UserError(permission === "people" ? "Your role cannot access employee photos and documents." : "Your role cannot manage users.", 403);
  if (!routeAllowed(access.role, request.nextUrl.pathname, request.method)) throw new UserError("Your role cannot access this section.", 403);
  if (!["GET", "HEAD"].includes(request.method) && !validOrigin(request)) throw new UserError("Same-origin request required.", 403);
  return access;
}
export async function boundedBody(request: NextRequest, max: number) {
  const declared = request.headers.get("content-length");
  if (declared && Number(declared) > max) throw new UserError("Request too large.", 413);
  const reader = request.body?.getReader();
  if (!reader) throw new UserError("A request body is required.");
  const chunks: Uint8Array[] = []; let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > max) { await reader.cancel(); throw new UserError("Request too large.", 413); }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
export async function userJson(request: NextRequest, allowed: string[]) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) throw new UserError("JSON request required.");
  let body;
  try { body = JSON.parse((await boundedBody(request, 4096)).toString("utf8")); }
  catch (error) { if (error instanceof UserError) throw error; throw new UserError("Invalid JSON request."); }
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) throw new UserError("Unexpected account fields.");
  // Uploading a body may take time. Revocation or a role change during that
  // upload must take effect before any synchronous account mutation begins.
  userAccess(request);
  return body as Record<string, unknown>;
}
export type UserRoute = { params: Promise<{ id: string }> };
export async function routeUserId(context: UserRoute) {
  const { id } = await context.params;
  if (!/^[a-zA-Z0-9-]{1,80}$/.test(id)) throw new UserError("Invalid account identifier.", 404);
  return id;
}
