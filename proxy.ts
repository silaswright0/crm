import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { hostRoute } from "@/lib/hosts";

/** Auth.js's session cookie: plain on http, __Secure- on https. Only its presence is checked here. */
const SESSION_COOKIES = ["authjs.session-token", "__Secure-authjs.session-token"];

/** Sends each request to the host that owns its page: marketing on MARKETING_URL, the app on APP_URL. */
export function proxy(request: NextRequest) {
  const route = hostRoute({
    // Caddy keeps the visitor's Host; X-Forwarded-Host covers a proxy that rewrites it.
    host: request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "",
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
    signedIn: SESSION_COOKIES.some((name) => request.cookies.has(name)),
  });
  return route ? NextResponse.redirect(route.location, route.status) : NextResponse.next();
}

export const config = {
  // Built files never move; everything else is checked.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
