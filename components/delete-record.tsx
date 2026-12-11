"use client";

import { useState } from "react";
import { PendingButton } from "@/components/pending-button";

/** Delete, with a second step that spells out what goes with the record and what stays. */
export function DeleteRecord({
  action,
  id,
  label,
  goes,
  stays,
}: {
  action: (formData: FormData) => void | Promise<void>;
  id: string;
  label: string;
  goes: string[];
  stays: string[];
}) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)} className="text-sm text-muted underline-offset-2 hover:text-lacquer hover:underline">
        {label}
      </button>
    );
  }
  return (
    <form action={action} className="space-y-2 border-l-4 border-lacquer pl-3">
      <input type="hidden" name="id" value={id} />
      <p className="text-sm font-medium">{label}? This cannot be undone.</p>
      {goes.length ? <p className="text-sm leading-6">Deleted with it: {goes.join("; ")}.</p> : null}
      {stays.length ? <p className="text-sm leading-6 text-muted">Kept: {stays.join("; ")}.</p> : null}
      <div className="flex flex-wrap gap-3">
        <PendingButton
          pending="Deleting…"
          className="border-2 border-lacquer bg-lacquer px-3 py-1.5 text-sm text-paper hover:bg-transparent hover:text-lacquer"
        >
          Yes, delete
        </PendingButton>
        <button type="button" onClick={() => setConfirming(false)} className="text-sm text-muted hover:text-ink">
          Cancel
        </button>
      </div>
    </form>
  );
}

