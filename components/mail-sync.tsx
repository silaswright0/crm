"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { syncMailNow, type MailSyncState } from "@/lib/mail-actions";
import { providerByKey } from "@/lib/mail-providers";
import { AppPasswordHint } from "@/components/mail-setup";

/** Checks the mailbox for new letters once the page is on screen, then redraws the page if any came
 * in. Shows a sign-in problem the same way the page used to. */
/** `providerKey`, not the provider itself: its RegExp cannot be passed from a server component. */
export function MailSync({ settingsLink = false, providerKey = null }: { settingsLink?: boolean; providerKey?: string | null }) {
  const router = useRouter();
  const [state, setState] = useState<MailSyncState | "checking">("checking");

  useEffect(() => {
    let live = true;
    syncMailNow()
      .then((result) => {
        if (!live) return;
        setState(result);
        if (result.ok && result.added > 0) router.refresh();
      })
      .catch(() => {
        if (live) setState({ ok: true, added: 0 });
      });
    return () => {
      live = false;
    };
  }, [router]);

  if (state === "checking") {
    return (
      <p role="status" className="py-2 font-mono text-[11px] text-muted">
        Checking for new mail…
      </p>
    );
  }
  if (state.ok || !state.note) return null;
  return (
    <div role="alert" className="py-3">
      <p className="text-sm leading-6 text-lacquer">
        <span className="font-medium">{state.note.label}.</span> {state.note.text}
      </p>
      {settingsLink ? <AppPasswordHint problem={state.problem} provider={providerByKey(providerKey ?? undefined) ?? null} /> : null}
      {settingsLink && (state.problem === "password" || state.problem === "second-factor") ? (
        <Link href="/mail?box=config" className="mt-2 inline-block text-sm text-lacquer underline underline-offset-2">
          Update the mailbox settings
        </Link>
      ) : null}
    </div>
  );
}
