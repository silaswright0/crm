"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { FieldResult } from "@/lib/actions";
import { fieldClass, labelClass } from "@/components/ui";

type Option = { value: string; label: string };

/**
 * A record field that reads as plain text and turns into an input when clicked. Enter or clicking
 * away saves it; Escape puts it back. A select saves as soon as it changes.
 */
export function InlineField({
  save,
  recordId,
  field,
  label,
  value,
  type = "text",
  options,
  required = false,
  placeholder,
  mergeBase,
  compact = false,
}: {
  save: (id: string, field: string, value: string) => Promise<FieldResult>;
  recordId: string;
  field: string;
  label: string;
  value: string;
  type?: "text" | "email" | "tel" | "select";
  options?: Option[];
  required?: boolean;
  placeholder?: string;
  /** Where a "merge" link for a duplicate goes, e.g. /people/<id>/merge. */
  mergeBase?: string;
  /** For a table cell: no visible label, a smaller field, and the save state beside it. */
  compact?: boolean;
}) {
  const [current, setCurrent] = useState(value);
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [problem, setProblem] = useState<Extract<FieldResult, { ok: false }> | null>(null);
  const inputRef = useRef<HTMLInputElement | HTMLSelectElement | null>(null);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Disabling a focused input fires blur; this keeps that from saving a second time.
  const busy = useRef(false);

  // A save elsewhere (a merge, another tab) refreshes the page with a new value.
  const [seen, setSeen] = useState(value);
  if (value !== seen && !editing) {
    setSeen(value);
    setCurrent(value);
    setDraft(value);
  }

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  useEffect(() => () => {
    if (savedTimer.current) clearTimeout(savedTimer.current);
  }, []);

  async function commit(next: string) {
    if (busy.current) return;
    if (next.trim() === current.trim()) {
      setEditing(false);
      setProblem(null);
      return;
    }
    if (required && !next.trim()) {
      setProblem({ ok: false, error: `${label} cannot be blank.` });
      return;
    }
    setState("saving");
    busy.current = true;
    const result = await save(recordId, field, next).catch((): FieldResult => ({ ok: false, error: "The connection dropped. Try again." }));
    busy.current = false;
    if (!result.ok) {
      setState("idle");
      setProblem(result);
      setEditing(true);
      return;
    }
    setCurrent(next.trim());
    setDraft(next.trim());
    setProblem(null);
    setEditing(false);
    setState("saved");
    if (savedTimer.current) clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setState("idle"), 2000);
  }

  function cancel() {
    setDraft(current);
    setProblem(null);
    setEditing(false);
  }

  const shown = type === "select" ? (options?.find((option) => option.value === current)?.label ?? "") : current;
  const inputId = `field-${field}-${recordId}`;
  const inputClass = compact ? `${fieldClass} min-w-32 px-2! py-1!` : fieldClass;
  const status = (
    <span aria-live="polite" className="shrink-0 font-mono text-[11px] text-muted">
      {state === "saving" ? "Saving…" : state === "saved" ? "Saved" : ""}
    </span>
  );

  return (
    <div>
      {compact ? (
        <label htmlFor={inputId} className="sr-only">
          {label}
        </label>
      ) : (
        <div className="flex items-baseline justify-between gap-2">
          <label htmlFor={inputId} className={labelClass}>
            {label}
          </label>
          {status}
        </div>
      )}
      <div className={compact ? "flex items-center gap-2" : ""}>
      {editing || (type === "select" && !compact) ? (
        type === "select" ? (
          <select
            id={inputId}
            ref={(node) => {
              inputRef.current = node;
            }}
            value={draft}
            disabled={state === "saving"}
            onChange={(event) => {
              setDraft(event.target.value);
              void commit(event.target.value);
            }}
            onBlur={() => {
              // In a table the list only shows while choosing; leaving it unchanged closes it.
              if (compact && !busy.current) cancel();
            }}
            onKeyDown={(event) => {
              if (compact && event.key === "Escape") {
                event.preventDefault();
                cancel();
              }
            }}
            className={inputClass}
          >
            {(options ?? []).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        ) : (
          <input
            id={inputId}
            ref={(node) => {
              inputRef.current = node;
            }}
            type={type}
            value={draft}
            placeholder={placeholder}
            disabled={state === "saving"}
            aria-invalid={problem ? true : undefined}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => void commit(draft)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void commit(draft);
              } else if (event.key === "Escape") {
                event.preventDefault();
                cancel();
              }
            }}
            className={inputClass}
          />
        )
      ) : (
        <button
          id={inputId}
          type="button"
          onClick={() => setEditing(true)}
          title={`Edit ${label.charAt(0).toLowerCase()}${label.slice(1)}`}
          className="-mx-1.5 block w-[calc(100%+0.75rem)] rounded-sm px-1.5 py-1 text-left text-sm hover:bg-quiet focus-visible:bg-quiet"
        >
          {shown ? <span className="break-words">{shown}</span> : <span className="text-muted">{compact ? "Add" : `Add ${label.toLowerCase()}`}</span>}
        </button>
      )}
      {compact ? status : null}
      </div>
      {problem ? (
        <p role="alert" className="mt-1 text-sm text-lacquer">
          {problem.error}
          {problem.other ? (
            <>
              {" "}
              <Link href={`/${mergeBase?.startsWith("/organizations") ? "organizations" : "people"}/${problem.other.id}`} className="underline underline-offset-2">
                Open {problem.other.name}
              </Link>
              {mergeBase ? (
                <>
                  {" or "}
                  <Link href={`${mergeBase}?with=${problem.other.id}`} className="underline underline-offset-2">
                    merge the two
                  </Link>
                </>
              ) : null}
              .
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
