import { NextResponse } from "next/server";
import { MICROSOFT_STATE_COOKIE, microsoftAuthorizeUrl, microsoftMailConfigured, signMicrosoftState } from "@/lib/microsoft-mail";
import { requireWorkspace } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const { workspace } = await requireWorkspace();
  const base = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  if (workspace.plan !== "pro") return NextResponse.redirect(`${base}/mail`);
  if (!microsoftMailConfigured()) return NextResponse.redirect(`${base}/mail?box=config&microsoft=config`);

  const state = signMicrosoftState(workspace.id);
  const response = NextResponse.redirect(microsoftAuthorizeUrl(state));
  response.cookies.set(MICROSOFT_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: base.startsWith("https://"),
    path: "/",
    maxAge: 600,
  });
  return response;
}
