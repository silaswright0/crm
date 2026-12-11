"use client";

import { useState } from "react";
import { deleteAutomation } from "@/lib/actions";
import { PendingButton } from "@/components/pending-button";
import { ghostClass } from "@/components/ui";

/** Remove, with a second press that says what goes with the rule. */
export function RemoveRule({ id, name, waiting, disabled }: { id: string; name: string; waiting: string; disabled?: boolean }) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button type="button" disabled={disabled} onClick={() => setConfirming(true)} className={ghostClass}>
        Remove
      </button>
    );
  }
  return (
    <form action={deleteAutomation} className="max-w-xs space-y-2">
      <input type="hidden" name="id" value={id} />
      <p className="text-sm">
        Remove “{name}”?{" "}
        {waiting ? `This also cancels ${waiting} still waiting. ` : ""}
        This cannot be undone.
      </p>
      <div className="flex flex-wrap gap-3">
        <PendingButton
          pending="Removing…"
          className="border-2 border-lacquer bg-lacquer px-3 py-1.5 text-sm text-paper hover:bg-transparent hover:text-lacquer"
        >
          Yes, remove it
        </PendingButton>
        <button type="button" onClick={() => setConfirming(false)} className="text-sm text-muted hover:text-ink">
          Cancel
        </button>
      </div>
    </form>
  );
}
