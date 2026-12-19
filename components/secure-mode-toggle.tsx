"use client";

import { useState, useTransition } from "react";
import { setSecureMode } from "@/lib/actions";

/** Classic on/off switch. Flipping it saves at once. */
export function SecureModeToggle({ enabled }: { enabled: boolean }) {
  const [on, setOn] = useState(enabled);
  const [pending, startTransition] = useTransition();

  return (
    <div className="mt-8 max-w-xl">
      <div className="flex items-center justify-between gap-4">
        <h3 className="text-sm font-medium">Secure mode</h3>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Secure mode"
          disabled={pending}
          onClick={() => {
            const next = !on;
            setOn(next);
            startTransition(async () => {
              try {
                await setSecureMode(next);
              } catch {
                setOn(!next);
              }
            });
          }}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-40 ${
            on ? "bg-lacquer" : "bg-line"
          }`}
        >
          <span
            aria-hidden
            className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-paper shadow-sm transition-transform ${
              on ? "translate-x-5" : "translate-x-0"
            }`}
          />
        </button>
      </div>
      <p className="mt-2 text-sm leading-6 text-muted">
        Off: cookies keep you signed in on this browser.
        <br />
        On: no cookies save the login, so you sign in again the next time you open the site.
      </p>
      {pending ? <p className="mt-1 text-sm text-muted">Saving…</p> : null}
    </div>
  );
}
