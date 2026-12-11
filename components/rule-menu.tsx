"use client";

import Link from "next/link";
import { useState } from "react";
import { deleteAutomation, rotateWebhookToken, setAutomationPaused } from "@/lib/actions";
import { Kebab, useCloseMenu } from "@/components/menus";

/** Every entry in the menu reads the same: a link, a form button, or a plain button. */
const itemClass = "block w-full py-1.5 text-left text-sm text-ink hover:text-lacquer disabled:text-muted";

/** A rule's actions, behind the ··· button: edit, pause or resume, a new webhook token, remove. */
export function RuleMenu({
  id,
  name,
  paused,
  webhook,
  waiting,
}: {
  id: string;
  name: string;
  paused: boolean;
  webhook: boolean;
  /** What removing it cancels, e.g. "1 letter". Empty when nothing waits. */
  waiting: string;
}) {
  return (
    <Kebab label={`Actions for ${name}`}>
      <RuleMenuBody id={id} name={name} paused={paused} webhook={webhook} waiting={waiting} />
    </Kebab>
  );
}

function RuleMenuBody({ id, name, paused, webhook, waiting }: { id: string; name: string; paused: boolean; webhook: boolean; waiting: string }) {
  const close = useCloseMenu();
  const [confirming, setConfirming] = useState(false);

  if (confirming) {
    return (
      <form action={deleteAutomation} onSubmit={() => close()} className="space-y-2">
        <input type="hidden" name="id" value={id} />
        <p className="text-sm">
          Remove “{name}”? {waiting ? `This also cancels ${waiting} still waiting. ` : ""}This cannot be undone.
        </p>
        <button type="submit" className={`${itemClass} text-lacquer`}>
          Yes, remove it
        </button>
        <button type="button" onClick={() => setConfirming(false)} className={itemClass}>
          Cancel
        </button>
      </form>
    );
  }

  return (
    <div className="divide-y divide-line">
      <Link href={`/automations/${id}`} onClick={() => close()} className={itemClass} role="menuitem">
        Edit
      </Link>
      <form action={setAutomationPaused} onSubmit={() => close()}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="paused" value={paused ? "0" : "1"} />
        <button type="submit" className={itemClass} role="menuitem">
          {paused ? "Resume" : "Pause"}
        </button>
      </form>
      {webhook ? (
        <form action={rotateWebhookToken} onSubmit={() => close()}>
          <input type="hidden" name="id" value={id} />
          <button type="submit" className={itemClass} role="menuitem">
            New token
          </button>
        </form>
      ) : null}
      <button type="button" onClick={() => setConfirming(true)} className={itemClass} role="menuitem">
        Remove
      </button>
    </div>
  );
}
