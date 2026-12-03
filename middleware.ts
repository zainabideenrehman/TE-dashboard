import { NextRequest, NextResponse } from "next/server";
import { authenticated, authorized, authRequired, dashboardOrigin, requestAccess, validOrigin } from "./lib/auth";
import { passwordChangeRoute, routeAllowed } from "./lib/user-roles";
import { deploymentDraining, deploymentMessage } from "./lib/deployment-state";

export function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (path.startsWith("/api/") && !path.startsWith("/api/auth/") && !["GET", "HEAD", "OPTIONS"].includes(req.method) && deploymentDraining() && (!authRequired() || authorized(req))) {
    return NextResponse.json({ error: deploymentMessage }, { status: 503, headers: { "Retry-After": "60", "Cache-Control": "no-store" } });
  }
  const publicProtocolPath = path === "/api/mcp" || path.startsWith("/api/oauth/") || path.startsWith("/api/auth/github/") || path.startsWith("/.well-known/");
  const publicBrandPath = path.startsWith("/brand/");
  if (path === "/login" || path === "/api/auth/login" || path === "/api/auth/logout" || publicProtocolPath || publicBrandPath) return NextResponse.next();
  const access = requestAccess(req);
  if (access) {
    if (access.user?.requirePasswordChange && !passwordChangeRoute(path, req.method)) {
      if (path.startsWith("/api/")) return NextResponse.json({ error: "Change your temporary password in Account settings before using the workspace.", code: "PASSWORD_CHANGE_REQUIRED" }, { status: 403, headers: { "Cache-Control": "no-store" } });
      return NextResponse.redirect(new URL("/account?required=1", dashboardOrigin(req)));
    }
    if (routeAllowed(access.role, path, req.method)) {
      if (path.startsWith("/api/") && !["GET", "HEAD", "OPTIONS"].includes(req.method) && !validOrigin(req)) return NextResponse.json({ error: "Same-origin request required." }, { status: 403, headers: { "Cache-Control": "no-store" } });
      return NextResponse.next();
    }
    if (path.startsWith("/api/")) return NextResponse.json({ error: "Your role does not have access to this section." }, { status: 403, headers: { "Cache-Control": "no-store" } });
    return NextResponse.redirect(new URL(access.home, dashboardOrigin(req)));
  }
  if (authenticated(req)) return NextResponse.json({ error: "Account unavailable." }, { status: 403 });
  if (path.startsWith("/api/")) return NextResponse.json({ error: "Please sign in." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  try { return NextResponse.redirect(new URL("/login", dashboardOrigin(req))); }
  catch { return NextResponse.json({ error: "Unrecognized dashboard host." }, { status: 400 }); }
}
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"], runtime: "nodejs" };
