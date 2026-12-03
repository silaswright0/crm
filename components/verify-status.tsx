"use client";

import { useSearchParams } from "next/navigation";

const notes: Record<string, string> = {
  sent: "A new link is on its way.",
  logged: "Local run: the new link was printed to the dev server's terminal.",
  failed: "The email could not be sent. Try again in a few minutes.",
  slow: "Too many links asked for. Wait a little, then try again.",
};

/** Says what happened after "Send a new link" (the action redirects with ?verify=...). */
export function VerifyStatus() {
  const result = useSearchParams().get("verify");
  const note = result ? notes[result] : null;
  return note ? <p className="w-full text-sm font-medium">{note}</p> : null;
}
