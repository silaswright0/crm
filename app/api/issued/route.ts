import { cookies } from "next/headers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// One-time token cookies, by kind: the name and the path each was set on.
const ISSUED = {
  mcp: { name: "ml_mcp_issued", path: "/mcp" },
  hook: { name: "ml_hook_issued", path: "/automations" },
  api: { name: "ml_api_issued", path: "/developers" },
  calendar: { name: "ml_calendar_issued", path: "/integrations" },
  booking: { name: "ml_booking_issued", path: "/integrations" },
} as const;

/** Drops a one-time token cookie once its page has shown the token. This is a route handler, not a
 * server action, on purpose: a server action that changes cookies makes Next re-render the page,
 * and that re-render (without the cookie) took the token off the screen a moment after it appeared. */
export async function POST(request: Request) {
  const kind = new URL(request.url).searchParams.get("kind");
  if (kind !== "mcp" && kind !== "hook" && kind !== "api" && kind !== "calendar" && kind !== "booking") return new Response(null, { status: 400 });
  const { name, path } = ISSUED[kind];
  (await cookies()).set(name, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: (process.env.APP_URL ?? "").startsWith("https://"),
    path,
    maxAge: 0,
  });
  return new Response(null, { status: 204 });
}
