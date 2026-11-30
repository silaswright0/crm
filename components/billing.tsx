"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { loadStripe } from "@stripe/stripe-js";
import { EmbeddedCheckout, EmbeddedCheckoutProvider } from "@stripe/react-stripe-js";
import { startCheckout } from "@/lib/actions";
import type { BillingInterval } from "@/lib/billing";
import { buttonClass, ghostClass } from "@/components/ui";

type Choice = { interval: BillingInterval; label: string; price: string };

/** The Pro tier card as a button. It opens a dialog to pick monthly or yearly, then Stripe's
 * embedded Checkout inside the same dialog. Stripe returns to /settings when payment completes. */
export function UpgradeToPro({
  publishableKey,
  choices,
  className,
  children,
}: {
  publishableKey: string;
  choices: Choice[];
  className: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [interval, setChoice] = useState<BillingInterval | null>(null);
  const [error, setError] = useState<string | null>(null);

  // loadStripe pulls in js.stripe.com, so it waits until someone actually picks a plan.
  const stripePromise = useMemo(() => (interval ? loadStripe(publishableKey) : null), [interval, publishableKey]);

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    const onClose = () => {
      setChoice(null);
      setError(null);
    };
    node.addEventListener("close", onClose);
    return () => node.removeEventListener("close", onClose);
  }, []);

  async function fetchClientSecret() {
    const result = await startCheckout(interval ?? "month");
    if ("error" in result) {
      setError(result.error);
      throw new Error(result.error);
    }
    return result.clientSecret;
  }

  return (
    <>
      <button type="button" onClick={() => dialog.current?.showModal()} className={className}>
        {children}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="billing-title"
        className="m-auto w-[min(40rem,calc(100vw-2rem))] border-2 border-ink bg-paper p-0 text-ink shadow-[7px_7px_0_#102033] backdrop:bg-sign/60"
      >
        <div className="flex items-baseline justify-between gap-4 border-b border-line px-5 py-4">
          <h2 id="billing-title" className="font-sign text-2xl tracking-[-0.03em]">
            Pro
          </h2>
          <form method="dialog">
            <button type="submit" className="text-sm text-muted hover:text-ink">
              Close
            </button>
          </form>
        </div>
        <div className="max-h-[80dvh] overflow-y-auto p-5">
          {error ? <p className="mb-4 text-sm text-lacquer">{error}</p> : null}
          {interval && stripePromise && !error ? (
            <EmbeddedCheckoutProvider key={interval} stripe={stripePromise} options={{ fetchClientSecret }}>
              <EmbeddedCheckout />
            </EmbeddedCheckoutProvider>
          ) : (
            <div className="space-y-4">
              <p className="text-sm leading-6 text-muted">
                Mail, Automations, and the MCP door. Cancel any time from Settings; Pro stays open to the end of the period you paid for.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {choices.map((choice, index) => (
                  <button
                    key={choice.interval}
                    type="button"
                    onClick={() => {
                      setError(null);
                      setChoice(choice.interval);
                    }}
                    className={`${index === 0 ? buttonClass : ghostClass} text-left`}
                  >
                    <span className="block">{choice.label}</span>
                    <span className="block font-mono text-[11px]">{choice.price}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}
