"use client";

import Link from "next/link";
import { useState } from "react";
import { bulkOrganizations, bulkPeople, saveOrganizationField, savePersonField, type BulkResult } from "@/lib/actions";
import { InlineField } from "@/components/inline-field";
import { EditLink, QuietMark, buttonClass, fieldClass, ghostClass, tableHeadClass } from "@/components/ui";

export type PersonRow = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  title: string | null;
  organizationId: string | null;
  organizationName: string | null;
  quiet: boolean;
  /** Already formatted on the server, so it reads the same as the rest of the page. */
  lastTouch: string | null;
};

export type OrganizationRow = {
  id: string;
  name: string;
  domain: string | null;
  industry: string | null;
  peopleCount: number;
  cardCount: number;
  quiet: boolean;
};

const BULK_MAX = 500;

/** A cell for a CSV file. Text that a spreadsheet would run as a formula is kept as text. */
function csvCell(value: string | null | undefined) {
  let text = value ?? "";
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Downloads rows as a CSV the import page reads back. */
function downloadCsv(name: string, header: string[], rows: (string | null)[][]) {
  const body = [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([`﻿${body}\r\n`], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

function useSelection(ids: string[]) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // Rows that left the list (deleted, or hidden by a filter) drop out of the selection.
  const live = new Set(ids);
  const selected = [...picked].filter((id) => live.has(id));
  const all = ids.length > 0 && selected.length === ids.length;
  return {
    selected,
    all,
    some: selected.length > 0 && !all,
    has: (id: string) => picked.has(id) && live.has(id),
    toggle: (id: string) =>
      setPicked((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    toggleAll: () => setPicked(all ? new Set() : new Set(ids)),
    clear: () => setPicked(new Set()),
  };
}

function SelectAll({ all, some, onChange, label }: { all: boolean; some: boolean; onChange: () => void; label: string }) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={all}
      ref={(node) => {
        if (node) node.indeterminate = some;
      }}
      onChange={onChange}
      className="size-4 accent-current"
    />
  );
}

/** The bar above a list while rows are ticked: what to do with them, and a confirm before deleting. */
function BulkBar({
  count,
  noun,
  onClear,
  onExport,
  onDelete,
  deleteNote,
  children,
  outcome,
  busy,
}: {
  count: number;
  noun: [string, string];
  onClear: () => void;
  onExport: () => void;
  onDelete: () => Promise<void>;
  deleteNote: string;
  children: React.ReactNode;
  outcome: BulkResult | null;
  busy: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  if (count === 0) {
    return outcome ? (
      <p role={outcome.ok ? "status" : "alert"} className={`mb-4 text-sm ${outcome.ok ? "" : "text-lacquer"}`}>
        {outcome.ok ? outcome.message : outcome.error}
      </p>
    ) : null;
  }
  return (
    <div role="region" aria-label="Ticked rows" className="sticky top-0 z-10 mb-4 border border-ink bg-paper px-4 py-3">
      {confirming ? (
        <div className="space-y-2">
          <p className="text-sm font-medium">
            Delete {plural(count, noun[0], noun[1])}? This cannot be undone.
          </p>
          <p className="text-sm leading-6 text-muted">{deleteNote}</p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                await onDelete();
                setConfirming(false);
              }}
              className="border-2 border-lacquer bg-lacquer px-3 py-1.5 text-sm text-paper hover:bg-transparent hover:text-lacquer"
            >
              {busy ? "Deleting…" : "Yes, delete"}
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirming(false)} className="text-sm text-muted hover:text-ink">
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-sm font-medium">{plural(count, `${noun[0]} ticked`, `${noun[1]} ticked`)}</p>
          {count > BULK_MAX ? <p className="text-sm text-lacquer">Tick {BULK_MAX} or fewer at a time.</p> : null}
          {children}
          <button type="button" onClick={onExport} className={ghostClass}>
            Export CSV
          </button>
          <button type="button" disabled={busy || count > BULK_MAX} onClick={() => setConfirming(true)} className={ghostClass}>
            Delete
          </button>
          <button type="button" onClick={onClear} className="text-sm text-muted hover:text-ink">
            Clear
          </button>
        </div>
      )}
      {outcome && !outcome.ok ? (
        <p role="alert" className="mt-2 text-sm text-lacquer">
          {outcome.error}
        </p>
      ) : null}
    </div>
  );
}

async function run(action: () => Promise<BulkResult>) {
  return action().catch((): BulkResult => ({ ok: false, error: "The connection dropped. Try again." }));
}

export function PeopleTable({ rows, organizations }: { rows: PersonRow[]; organizations: { id: string; name: string }[] }) {
  const selection = useSelection(rows.map((row) => row.id));
  const [outcome, setOutcome] = useState<BulkResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState("");
  const options = [{ value: "", label: "None" }, ...organizations.map((choice) => ({ value: choice.id, label: choice.name }))];

  async function apply(action: () => Promise<BulkResult>) {
    setBusy(true);
    const result = await run(action);
    setBusy(false);
    setOutcome(result);
    if (result.ok) selection.clear();
  }

  return (
    <>
      <BulkBar
        count={selection.selected.length}
        noun={["person", "people"]}
        outcome={outcome}
        busy={busy}
        onClear={selection.clear}
        onExport={() => {
          const picked = new Set(selection.selected);
          downloadCsv(
            "people",
            ["Name", "Email", "Phone", "Title", "Organization"],
            rows.filter((row) => picked.has(row.id)).map((row) => [row.name, row.email, row.phone, row.title, row.organizationName]),
          );
        }}
        onDelete={() => apply(() => bulkPeople({ ids: selection.selected, action: "delete" }))}
        deleteNote="Their own notes and open next steps go too. Their cards stay, with no contact, and their mail stays in Mail."
      >
        <div className="flex items-center gap-2">
          <label htmlFor="bulk-organization" className="text-sm">
            Set organization
          </label>
          <select id="bulk-organization" value={target} onChange={(event) => setTarget(event.target.value)} className={`${fieldClass} w-auto! py-1.5!`}>
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy || selection.selected.length > BULK_MAX}
            onClick={() => apply(() => bulkPeople({ ids: selection.selected, action: "organization", organizationId: target }))}
            className={buttonClass}
          >
            {busy ? "Saving…" : "Apply"}
          </button>
        </div>
      </BulkBar>
      <div className="overflow-x-auto border-y border-line">
        <table className="w-full min-w-[48rem] text-left text-sm">
          <thead className={tableHeadClass}>
            <tr>
              <th className="w-8 py-3 font-normal">
                <SelectAll all={selection.all} some={selection.some} onChange={selection.toggleAll} label="Tick everyone listed" />
              </th>
              <th className="py-3 font-normal">Name</th>
              <th className="py-3 font-normal">Title</th>
              <th className="py-3 font-normal">Organization</th>
              <th className="py-3 font-normal">Email</th>
              <th className="py-3 font-normal">Last touch</th>
              <th className="py-3 font-normal"> </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((person) => (
              <tr key={person.id} className={`border-t border-line ${person.quiet ? "bg-quiet" : ""} ${selection.has(person.id) ? "bg-caution!" : ""}`}>
                <td className="py-2 pr-2 align-middle">
                  <input
                    type="checkbox"
                    aria-label={`Tick ${person.name}`}
                    checked={selection.has(person.id)}
                    onChange={() => selection.toggle(person.id)}
                    className="size-4 accent-current"
                  />
                </td>
                <td className="py-2 pr-4">
                  <Link href={`/people/${person.id}`} className="font-medium hover:text-lacquer">
                    {person.name}
                  </Link>
                </td>
                <td className="py-2 pr-4">
                  <InlineField compact save={savePersonField} recordId={person.id} field="title" label={`Title for ${person.name}`} value={person.title ?? ""} />
                </td>
                <td className="py-2 pr-4">
                  <InlineField
                    compact
                    save={savePersonField}
                    recordId={person.id}
                    field="organizationId"
                    label={`Organization for ${person.name}`}
                    type="select"
                    value={person.organizationId ?? ""}
                    options={options}
                  />
                </td>
                <td className="py-2 pr-4">{person.email ?? "—"}</td>
                <td className="py-2 pr-4">{person.lastTouch ?? "—"}</td>
                <td className="py-2 text-right">
                  <div className="flex items-center justify-end gap-2">
                    {person.quiet ? <QuietMark /> : null}
                    <EditLink href={`/people/${person.id}`} label={`Edit ${person.name}`} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function OrganizationsTable({ rows }: { rows: OrganizationRow[] }) {
  const selection = useSelection(rows.map((row) => row.id));
  const [outcome, setOutcome] = useState<BulkResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [industry, setIndustry] = useState("");
  const pickedRows = rows.filter((row) => selection.has(row.id));
  const withCards = pickedRows.filter((row) => row.cardCount > 0).length;

  async function apply(action: () => Promise<BulkResult>) {
    setBusy(true);
    const result = await run(action);
    setBusy(false);
    setOutcome(result);
    if (result.ok) selection.clear();
  }

  return (
    <>
      <BulkBar
        count={selection.selected.length}
        noun={["organization", "organizations"]}
        outcome={outcome}
        busy={busy}
        onClear={selection.clear}
        onExport={() =>
          downloadCsv(
            "organizations",
            ["Organization", "Website", "Industry"],
            pickedRows.map((row) => [row.name, row.domain, row.industry]),
          )
        }
        onDelete={() => apply(() => bulkOrganizations({ ids: selection.selected, action: "delete" }))}
        deleteNote={[
          "Their people stay, with no organization, and so do notes written on people.",
          withCards
            ? `${plural(withCards, "of these still has cards and will be kept", "of these still have cards and will be kept")}: merge those into another organization instead.`
            : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void apply(() => bulkOrganizations({ ids: selection.selected, action: "industry", industry }));
          }}
        >
          <label htmlFor="bulk-industry" className="text-sm">
            Set industry
          </label>
          <input
            id="bulk-industry"
            value={industry}
            onChange={(event) => setIndustry(event.target.value)}
            placeholder="Blank clears it"
            className={`${fieldClass} w-44! py-1.5!`}
          />
          <button type="submit" disabled={busy || selection.selected.length > BULK_MAX} className={buttonClass}>
            {busy ? "Saving…" : "Apply"}
          </button>
        </form>
      </BulkBar>
      <div className="overflow-x-auto border-y border-line">
        <table className="w-full min-w-[44rem] text-left text-sm">
          <thead className={tableHeadClass}>
            <tr>
              <th className="w-8 py-3 font-normal">
                <SelectAll all={selection.all} some={selection.some} onChange={selection.toggleAll} label="Tick every organization listed" />
              </th>
              <th className="py-3 font-normal">Name</th>
              <th className="py-3 font-normal">Industry</th>
              <th className="py-3 font-normal">Domain</th>
              <th className="py-3 font-normal">People</th>
              <th className="py-3 font-normal">Cards</th>
              <th className="py-3 font-normal"> </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((organization) => (
              <tr
                key={organization.id}
                className={`border-t border-line ${organization.quiet ? "bg-quiet" : ""} ${selection.has(organization.id) ? "bg-caution!" : ""}`}
              >
                <td className="py-2 pr-2 align-middle">
                  <input
                    type="checkbox"
                    aria-label={`Tick ${organization.name}`}
                    checked={selection.has(organization.id)}
                    onChange={() => selection.toggle(organization.id)}
                    className="size-4 accent-current"
                  />
                </td>
                <td className="py-2 pr-4">
                  <Link href={`/organizations/${organization.id}`} className="font-medium hover:text-lacquer">
                    {organization.name}
                  </Link>
                </td>
                <td className="py-2 pr-4">
                  <InlineField
                    compact
                    save={saveOrganizationField}
                    recordId={organization.id}
                    field="industry"
                    label={`Industry for ${organization.name}`}
                    value={organization.industry ?? ""}
                  />
                </td>
                <td className="py-2 pr-4">{organization.domain ?? "—"}</td>
                <td className="py-2 pr-4">{organization.peopleCount}</td>
                <td className="py-2 pr-4">{organization.cardCount}</td>
                <td className="py-2 text-right">
                  <div className="flex items-center justify-end gap-2">
                    {organization.quiet ? <QuietMark /> : null}
                    <EditLink href={`/organizations/${organization.id}`} label={`Edit ${organization.name}`} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
