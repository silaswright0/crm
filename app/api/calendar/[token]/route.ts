import { calendarForToken } from "@/lib/calendar-feed";
import { allow } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HOUR_MS = 60 * 60 * 1000;

/** GET /api/calendar/mlc_….ics: the user's open next steps as an iCalendar feed. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const token = (await params).token.replace(/\.ics$/i, "");
  // Calendar apps poll; a few hundred an hour is far more than any of them asks for.
  if (!allow(`calendar:${token.slice(0, 64)}`, 300, HOUR_MS)) return new Response("Too many requests.", { status: 429 });
  const body = await calendarForToken(token);
  if (!body) return new Response("This calendar link is not active.", { status: 404, headers: { "cache-control": "no-store" } });
  return new Response(body, {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": 'inline; filename="musterlog-next-steps.ics"',
      "cache-control": "private, max-age=900",
      "x-robots-tag": "noindex",
    },
  });
}
