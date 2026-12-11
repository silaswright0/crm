"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

export type HelpLinks = { consultUrl: string | null; contact: string | null };

/** A quiet "Help" link in the header: the guides, the free setup call, and an email address. */
export function HelpMenu({ consultUrl, contact }: HelpLinks) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (event.target instanceof Node && wrapRef.current?.contains(event.target)) return;
      setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative flex items-center">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
        className="p-0 text-sm leading-none text-muted hover:text-ink"
      >
        Help
      </button>
      {open ? (
        <div
          id={menuId}
          role="menu"
          className="absolute right-0 top-full z-30 mt-3 w-64 border border-sign bg-paper p-3 shadow-[4px_4px_0_#102033]"
        >
          <Link role="menuitem" href="/help" onClick={() => setOpen(false)} className="block py-1.5 hover:text-lacquer">
            <span className="block text-sm">Help guides</span>
            <span className="block text-xs text-muted">Setup, mail, automations, billing.</span>
          </Link>
          {consultUrl ? (
            <a
              role="menuitem"
              href={consultUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpen(false)}
              className="block py-1.5 hover:text-lacquer"
            >
              <span className="block text-sm">Book a free setup call</span>
              <span className="block text-xs text-muted">20 minutes. We set up your boards with you.</span>
            </a>
          ) : null}
          {contact ? (
            <a role="menuitem" href={`mailto:${contact}`} onClick={() => setOpen(false)} className="block py-1.5 hover:text-lacquer">
              <span className="block text-sm">Email us</span>
              <span className="block truncate text-xs text-muted">{contact}</span>
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** One quiet line under an import page's heading, offering to do the import together. */
export function ImportHelp({ consultUrl }: { consultUrl: string | null }) {
  if (!consultUrl) return null;
  return (
    <p className="-mt-4 mb-6 text-sm text-muted">
      Messy spreadsheet?{" "}
      <a href={consultUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-ink">
        We can do the import with you on a free call.
      </a>
    </p>
  );
}
