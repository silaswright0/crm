import { billingConfigured, handleWebhook } from "@/lib/billing";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Stripe → this book. The signature is checked against the raw body before anything is read. */
export async function POST(request: Request) {
  if (!billingConfigured()) return new Response("Billing is not configured.", { status: 404 });
  const signature = request.headers.get("stripe-signature");
  if (!signature) return new Response("Missing signature.", { status: 400 });
  const payload = await request.text();
  const ok = await handleWebhook(payload, signature);
  if (!ok) return new Response("Bad signature.", { status: 400 });
  return new Response(null, { status: 200 });
}
