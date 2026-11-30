import { NextResponse } from "next/server";
import { billingConfigured, createPortal } from "@/lib/billing";
import { requireWorkspace } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Opens Stripe's billing page for this book: card, interval, invoices, cancel. A plain link (GET)
 * rather than a form post, so the hop to billing.stripe.com is an ordinary navigation. */
export async function GET() {
  const { workspace } = await requireWorkspace();
  const base = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  if (!billingConfigured()) return NextResponse.redirect(`${base}/settings`);
  const url = await createPortal(workspace);
  return NextResponse.redirect(url ?? `${base}/settings?billing=none`);
}
