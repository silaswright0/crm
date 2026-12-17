"use client";

import { useState } from "react";
import { undoImportAction } from "@/lib/actions";
import type { BookSummary } from "@/lib/import-fields";
import type { ImportRecord, UndoSummary } from "@/lib/import-undo";
import { ghostClass, kickerClass } from "@/components/ui";

function counted(count: number, one: string, many: string) {
  return count ? `${count.toLocaleString()} ${count === 1 ? one : many}` : null;
}

function list(parts: (string | null)[]) {
  const kept = parts.filter((part): part is string => Boolean(part));
  if (kept.length <= 1) return kept[0] ?? "";
  return `${kept.slice(0, -1).join(", ")} and ${kept[kept.length - 1]}`;
}

export function addedLine(summary: BookSummary) {
  const added = list([
    counted(summary.deals.created, "deal", "deals"),
    counted(summary.people.created, "person", "people"),
    counted(summary.organizations.created, "organization", "organizations"),
  ]);
  return added ? `Added ${added}.` : "Nothing new was added.";
}

export function undoneLine(summary: UndoSummary) {
  const removed = list([
    counted(summary.removed.deals, "deal", "deals"),
    counted(summary.removed.people, "person", "people"),
    counted(summary.removed.organizations, "organization", "organizations"),
    counted(summary.removed.notes, "note", "notes"),
    counted(summary.removed.nextActions, "next step", "next steps"),
  ]);
  const kept = list([
    counted(summary.kept.deals, "deal", "deals"),
    counted(summary.kept.people, "person", "people"),
    counted(summary.kept.organizations, "organization", "organizations"),
  ]);
  return `${removed ? `Removed ${removed}.` : "Nothing needed removing."}${kept ? ` Kept ${kept} that had been worked on since.` : ""}`;
}

/** Undo for one import, with a second press to confirm. */
export function UndoButton({ importId, compact = false }: { importId: string; compact?: boolean }) {
  const [stage, setStage] = useState<"idle" | "confirm" | "working">("idle");
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(null);

  async function undo() {
    setStage("working");
    const response = await undoImportAction(importId).catch(() => ({ error: "The connection dropped. Try again." }));
    setOutcome("error" in response ? { ok: false, text: response.error } : { ok: true, text: undoneLine(response.summary) });
    setStage("idle");
  }

  if (outcome?.ok) return <p className="text-sm">Import undone. {outcome.text}</p>;
  return (
    <div className={compact ? "" : "border-t border-line pt-4"}>
      {stage === "idle" ? (
        <>
          {!compact ? <p className="mb-2 text-sm text-muted">Something wrong? For the next 24 hours you can take back what this import added.</p> : null}
          <button type="button" onClick={() => setStage("confirm")} className={compact ? "text-sm underline underline-offset-2 hover:text-lacquer" : ghostClass}>
            Undo this import
          </button>
        </>
      ) : (
        <div className="space-y-2">
          <p className="text-sm">
            Remove the deals, people, and organizations this import added, and the notes and next steps it wrote? Anything changed since is
            kept. What it updated on records already there stays as it is.
          </p>
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={undo} disabled={stage === "working"} className="border-2 border-lacquer bg-lacquer px-3 py-1.5 text-sm text-paper hover:bg-transparent hover:text-lacquer">
              {stage === "working" ? "Undoing…" : "Yes, undo it"}
            </button>
            <button type="button" onClick={() => setStage("idle")} disabled={stage === "working"} className="text-sm text-muted hover:text-ink">
              Cancel
            </button>
          </div>
        </div>
      )}
      {outcome && !outcome.ok ? (
        <p role="alert" className="mt-2 text-sm text-lacquer">
          {outcome.text}
        </p>
      ) : null}
    </div>
  );
}

function when(date: Date) {
  return new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(date);
}

/** The last 24 hours' imports, each with its undo. Older import records are deleted. */
export function RecentImports({ imports, bare = false }: { imports: ImportRecord[]; bare?: boolean }) {
  if (!imports.length) return null;
  return (
    <section className={bare ? "" : "mb-8"}>
      {bare ? null : <p className={kickerClass}>Recent imports</p>}
      <ul className="mt-2 divide-y divide-line border-y border-line text-sm">
        {imports.map((record) => (
          <li key={record.id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-2.5">
            <div className="min-w-0">
              <span className="font-medium">{record.source}</span>
              <span className="ml-2 font-mono text-[11px] text-muted">{when(new Date(record.createdAt))}</span>
              <p className="text-muted">{record.undoneAt && record.undoSummary ? `Undone. ${undoneLine(record.undoSummary)}` : addedLine(record.summary)}</p>
            </div>
            {record.undoableUntil ? (
              <UndoButton importId={record.id} compact />
            ) : !record.undoneAt ? (
              <span className="font-mono text-[11px] text-muted">Can no longer be undone</span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
