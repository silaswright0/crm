import type { NextRequest } from "next/server";
import { handlers } from "@/auth";
import { withSessionCookiePolicy } from "@/lib/session-cookie";

export async function GET(request: NextRequest) {
  return withSessionCookiePolicy(await handlers.GET(request));
}

export async function POST(request: NextRequest) {
  return withSessionCookiePolicy(await handlers.POST(request));
}
