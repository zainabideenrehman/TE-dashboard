import { NextRequest, NextResponse } from "next/server";
import { authorized, authRequired, dashboardOrigin } from "./lib/auth";
import { deploymentDraining, deploymentMessage } from "./lib/deployment-state";

export function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (path.startsWith("/api/") && !path.startsWith("/api/auth/") && !["GET", "HEAD", "OPTIONS"].includes(req.method) && deploymentDraining() && (!authRequired() || authorized(req))) {
    return NextResponse.json({ error: deploymentMessage }, { status: 503, headers: { "Retry-After": "60", "Cache-Control": "no-store" } });
  }
  const publicProtocolPath = path === "/api/mcp" || path.startsWith("/api/oauth/") || path.startsWith("/api/auth/github/") || path.startsWith("/.well-known/");
  const publicBrandPath = path.startsWith("/brand/");
  const localChatPath = !authRequired() && (path === "/chat" || path.startsWith("/api/chat/"));
  if (path === "/login" || path === "/api/auth/login" || path === "/api/auth/logout" || publicProtocolPath || publicBrandPath || localChatPath) return NextResponse.next();
  if (authorized(req)) return NextResponse.next();
  if (path.startsWith("/api/")) return NextResponse.json({ error: "Please sign in." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  try { return NextResponse.redirect(new URL("/login", dashboardOrigin(req))); }
  catch { return NextResponse.json({ error: "Unrecognized dashboard host." }, { status: 400 }); }
}
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"], runtime: "nodejs" };
