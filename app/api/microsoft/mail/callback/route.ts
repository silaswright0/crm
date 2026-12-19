import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import * as book from "@/lib/book";
import { exchangeMicrosoftCode, MICROSOFT_STATE_COOKIE, readMicrosoftState } from "@/lib/microsoft-mail";
import { requireWorkspace, workspaceContext } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function finish(base: string, microsoft: string) {
  const response = NextResponse.redirect(`${base}/mail?box=config&microsoft=${microsoft}`);
  response.cookies.set(MICROSOFT_STATE_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  return response;
}

function same(left: string, right: string) {
  return left.length === right.length && left === right;
}

export async function GET(request: Request) {
  const base = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const url = new URL(request.url);
  const state = url.searchParams.get("state");
  const parsed = state ? readMicrosoftState(state) : null;

  // An admin approving the organization may not have a MusterLog session. The consent is already
  // recorded at Microsoft by the time this redirect arrives.
  if (url.searchParams.get("admin_consent")?.toLowerCase() === "true") {
    if (!parsed) return new Response("That approval link expired.", { status: 400, headers: { "content-type": "text/plain; charset=utf-8" } });
    const context = await workspaceContext();
    if (!context || context.workspace.id !== parsed.workspaceId) {
      return new Response("MusterLog is approved for your organization. Each person can sign in with Microsoft from the Mail page.", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    return finish(base, "approved");
  }

  const { workspace } = await requireWorkspace();
  const cookieState = (await cookies()).get(MICROSOFT_STATE_COOKIE)?.value ?? null;
  const description = url.searchParams.get("error_description") ?? "";
  if (/AADSTS65001|admin consent|consent_required/i.test(description)) return finish(base, "admin");
  if (url.searchParams.get("error") || workspace.plan !== "pro") return finish(base, "denied");
  const code = url.searchParams.get("code");
  if (!code || !state || !cookieState || !parsed || !same(state, cookieState) || parsed.workspaceId !== workspace.id) {
    return finish(base, "state");
  }

  const granted = await exchangeMicrosoftCode(code);
  if (!granted.ok) return finish(base, granted.reason);
  const saved = await book.saveMicrosoftMail(workspace.id, granted);
  if (!saved.ok) return finish(base, "token");
  revalidatePath("/", "layout");
  return finish(base, "connected");
}
