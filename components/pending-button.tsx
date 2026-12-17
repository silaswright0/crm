"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";

/** A submit button that says what is happening while its form's server action runs. */
export function PendingButton({
  className,
  pending,
  children,
  disabled = false,
}: {
  className: string;
  pending: string;
  children: ReactNode;
  disabled?: boolean;
}) {
  const status = useFormStatus();
  return (
    <button type="submit" className={className} disabled={disabled || status.pending} aria-busy={status.pending}>
      {status.pending ? pending : children}
    </button>
  );
}
