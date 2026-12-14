import { readBooking } from "@/lib/booking";
import { addressFrom, allow } from "@/lib/rate-limit";
import { enqueueWebhook } from "@/lib/schedule";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HOUR_MS = 60 * 60 * 1000;

// The same webhook rule as POST /api/hooks, with its token in the link instead of a header, for
// services that cannot send headers: Calendly, Cal.com, and simple form tools. Their own JSON shapes
// are read too (lib/booking.ts).

export function GET() {
  return Response.json({ error: "POST a JSON body with an email, or point Calendly or Cal.com here." }, { status: 405, headers: { Allow: "POST" } });
}

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const address = addressFrom(request.headers.get("x-forwarded-for"), request.headers.get("x-real-ip"));
  if (!allow(`hook-ip:${address}`, 120, HOUR_MS)) {
    return Response.json({ error: "Too many webhook calls. Wait and try again." }, { status: 429 });
  }
  const token = (await params).token;
  if (!/^[0-9a-f]{32}$/i.test(token)) return Response.json({ error: "That webhook is not on a book." }, { status: 404 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "POST a JSON body with an email." }, { status: 400 });
  }
  const booking = readBooking(body);
  // Cancellations, reschedules, and test pings are answered so the sender does not retry them.
  if (booking.kind === "ignore") return Response.json({ ignored: true, reason: booking.reason }, { status: 200 });
  const result = await enqueueWebhook(token, booking.contact);
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ ...result, source: booking.source }, { status: 202 });
}
