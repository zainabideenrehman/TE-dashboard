import { NextRequest, NextResponse } from "next/server";
import { changeUserPassword, publicUser, UserError } from "@/lib/user-store";
import { cookieName, createSession, dashboardOrigin, sessionSeconds, verifyPassword } from "@/lib/auth";
import { privateHeaders, userAccess, userFailure, userJson } from "@/lib/user-api";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const attempts = new Map<string, { count: number; until: number }>();
export async function POST(request: NextRequest) {
  try {
    const access = userAccess(request);
    if (!access.user) throw new UserError("Sign in before changing your password.", 401);
    const body = await userJson(request, ["currentPassword", "newPassword"]);
    if (typeof body.currentPassword !== "string" || body.currentPassword.length > 256 || typeof body.newPassword !== "string" || body.newPassword.length < 12 || body.newPassword.length > 128) throw new UserError("Enter your current password and a new password of 12–128 characters.");
    const now = Date.now();
    for (const [id, value] of attempts) if (value.until <= now) attempts.delete(id);
    const attempt = attempts.get(access.user.id) || { count: 0, until: now + 15 * 60_000 };
    if (attempts.size >= 1000 || attempt.count >= 5) throw new UserError("Too many password attempts. Try again in 15 minutes.", 429);
    attempt.count++; attempts.set(access.user.id, attempt);
    const account = verifyPassword(access.user.email, body.currentPassword);
    if (!account) throw new UserError("Current password is incorrect.", 400);
    if (body.currentPassword === body.newPassword) throw new UserError("Choose a different new password.");
    const user = changeUserPassword(access.user.id, body.newPassword, account.hash);
    attempts.delete(access.user.id);
    const response = NextResponse.json({ user: publicUser(user) }, { headers: privateHeaders });
    response.cookies.set(cookieName, createSession(user), { httpOnly: true, secure: dashboardOrigin(request).startsWith("https://") || !!process.env.VERCEL, sameSite: "strict", path: "/", maxAge: sessionSeconds });
    return response;
  } catch (error) { return userFailure(error); }
}
