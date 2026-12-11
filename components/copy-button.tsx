"use client";

import { useEffect, useState } from "react";

/** A small "Copy" button for tokens, keys, addresses, and config. Falls back to selecting the text
 * where the clipboard is unavailable (plain http, or a browser that refuses). */
export function CopyButton({ value, label = "Copy", tone = "light" }: { value: string; label?: string; tone?: "light" | "dark" }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (state === "idle") return;
    const timer = window.setTimeout(() => setState("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [state]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
      return;
    } catch {
      // Fall through to the older way, which some browsers and embedded views still allow.
    }
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    area.remove();
    setState(copied ? "copied" : "failed");
  }

  const colours =
    tone === "dark" ? "border-sign-muted text-paper hover:border-paper" : "border-line bg-paper text-ink hover:border-ink";
  return (
    <button
      type="button"
      onClick={copy}
      aria-live="polite"
      className={`shrink-0 border px-2.5 py-1 font-mono text-[11px] leading-none ${colours}`}
    >
      {state === "copied" ? "Copied" : state === "failed" ? "Select and copy" : label}
    </button>
  );
}
