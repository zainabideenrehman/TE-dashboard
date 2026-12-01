import { NextRequest, NextResponse } from "next/server";
import { cookieName, dashboardOrigin, validOrigin } from "@/lib/auth";
export async function POST(req: NextRequest) {
  if (!validOrigin(req)) return NextResponse.json({ error: "Same-origin request required." }, { status: 403 });
  const origin = dashboardOrigin(req);
  const response = NextResponse.redirect(new URL("/login", origin), 303);
  response.cookies.set(cookieName, "", { httpOnly: true, secure: origin.startsWith("https://") || !!process.env.VERCEL, sameSite: "strict", path: "/", maxAge: 0 });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
