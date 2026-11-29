import { addressFrom, allow } from "@/lib/rate-limit";
import { enqueueWebhook } from "@/lib/schedule";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HOUR_MS = 60 * 60 * 1000;

export function GET() {
  return Response.json({ error: "POST a JSON body with an email. Send the webhook token in the Authorization header." }, { status: 405, headers: { Allow: "POST" } });
}

export async function POST(request: Request) {
  const address = addressFrom(request.headers.get("x-forwarded-for"), request.headers.get("x-real-ip"));
  if (!allow(`hook-ip:${address}`, 120, HOUR_MS)) {
    return Response.json({ error: "Too many webhook calls. Wait and try again." }, { status: 429 });
  }

  const header = request.headers.get("authorization") ?? "";
  const token = header.match(/^Bearer\s+(\S+)$/i)?.[1] ?? "";
  if (!token) return Response.json({ error: "A bearer token is required." }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "POST a JSON body with an email." }, { status: 400 });
  }
  const email = body && typeof body === "object" && "email" in body ? String((body as { email: unknown }).email) : "";
  const result = await enqueueWebhook(token, email);
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ ok: true, dueAt: result.dueAt }, { status: 202 });
}
