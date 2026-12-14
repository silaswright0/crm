"use client";

import { useEffect } from "react";

/** Drops the one-time cookie once the token is on screen, so a reload does not show it again.
 * It posts to a route handler rather than calling a server action: a server action would re-render
 * the page without the cookie and take the token off the screen before it could be copied. */
export function ForgetIssuedToken({ kind = "mcp" }: { kind?: "mcp" | "hook" | "api" | "calendar" | "booking" }) {
  useEffect(() => {
    void fetch(`/api/issued?kind=${kind}`, { method: "POST", keepalive: true });
  }, [kind]);
  return null;
}
