"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { importBatch } from "@/lib/actions";
import {
  BATCH_BYTES,
  BATCH_ROWS,
  DUPLICATE_LABELS,
  DUPLICATE_MODES,
  MAX_FILE_BYTES,
  MAX_ROWS,
  emptySummary,
  fieldsFor,
  guessTargets,
  normalizeOrganization,
  normalizePerson,
  rawRows,
  retarget,
  templateCsv,
  type ColumnTarget,
  type DuplicateMode,
  type ImportKind,
  type ImportSummary,
  type RawRow,
} from "@/lib/import-fields";
import { decodeText, parseByName, parseText, toTable, type Sheet } from "@/lib/import-parse";
import { parseXlsx } from "@/lib/import-xlsx";
import { buttonClass, fieldClass, ghostClass, kickerClass, labelClass, tableHeadClass } from "@/components/ui";

type Source = { id: number; name: string; sheet: Sheet };
type Progress = { done: number; total: number };

const WORDS: Record<ImportKind, { one: string; many: string; list: string }> = {
  people: { one: "person", many: "people", list: "/people" },
  organizations: { one: "organization", many: "organizations", list: "/organizations" },
};

function plural(count: number, kind: ImportKind) {
  return `${count.toLocaleString()} ${count === 1 ? WORDS[kind].one : WORDS[kind].many}`;
}

function addSummary(total: ImportSummary, part: ImportSummary): ImportSummary {
  return {
    created: total.created + part.created,
    updated: total.updated + part.updated,
    unchanged: total.unchanged + part.unchanged,
    skipped: total.skipped + part.skipped,
    merged: total.merged + part.merged,
    organizationsCreated: total.organizationsCreated + part.organizationsCreated,
    problems: [...total.problems, ...part.problems],
  };
}

/** Batches small enough for one request each: at most BATCH_ROWS rows and about BATCH_BYTES of JSON. */
function batches(rows: RawRow[]) {
  const out: RawRow[][] = [];
  let current: RawRow[] = [];
  let bytes = 0;
  for (const row of rows) {
    const size = JSON.stringify(row).length;
    if (current.length && (current.length >= BATCH_ROWS || bytes + size > BATCH_BYTES)) {
      out.push(current);
      current = [];
      bytes = 0;
    }
    current.push(row);
    bytes += size;
  }
  if (current.length) out.push(current);
  return out;
}

async function readFile(kind: ImportKind, file: File): Promise<Sheet> {
  const name = file.name.toLowerCase();
  if (file.size > MAX_FILE_BYTES) throw new Error("That file is over 5 MB. Split it into smaller files.");
  if (name.endsWith(".xls")) throw new Error("Old Excel files (.xls) cannot be read. In Excel, save it as .xlsx or CSV.");
  if (name.endsWith(".numbers")) throw new Error("Numbers files cannot be read. In Numbers, use File → Export To → CSV.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (name.endsWith(".xlsx") || (bytes[0] === 0x50 && bytes[1] === 0x4b)) return parseXlsx(bytes);
  return parseByName(kind, file.name, decodeText(bytes));
}

function downloadTemplate(kind: ImportKind) {
  const url = URL.createObjectURL(new Blob([templateCsv(kind)], { type: "text/csv" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `musterlog-${kind}-template.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

export function Importer({ kind }: { kind: ImportKind }) {
  const [source, setSource] = useState<Source | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);

  async function open(read: () => Promise<Omit<Source, "id">>) {
    setError(null);
    setReading(true);
    try {
      const next = await read();
      if (!next.sheet.rows.some((row) => row.some((cell) => cell.trim()))) throw new Error("There is nothing to import in that.");
      setSource({ ...next, id: Date.now() });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "That could not be read.");
    } finally {
      setReading(false);
    }
  }

  if (source) return <Review key={source.id} kind={kind} source={source} onBack={() => setSource(null)} />;

  return (
    <Choose
      kind={kind}
      error={error}
      reading={reading}
      onFile={(file) => open(async () => ({ name: file.name, sheet: await readFile(kind, file) }))}
      onPaste={(text) => open(async () => ({ name: "", sheet: text.trimStart().startsWith("BEGIN:VCARD") || /^[[{]/.test(text.trim()) ? parseByName(kind, "", text) : parseText(kind, text, "pasted text") }))}
    />
  );
}

function Choose({
  kind,
  error,
  reading,
  onFile,
  onPaste,
}: {
  kind: ImportKind;
  error: string | null;
  reading: boolean;
  onFile: (file: File) => void;
  onPaste: (text: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [pasted, setPasted] = useState("");

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
      <div className="space-y-6">
        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            const file = event.dataTransfer.files[0];
            if (file) onFile(file);
          }}
          className={`border-2 border-dashed p-8 text-center ${dragging ? "border-lacquer bg-quiet" : "border-line"}`}
        >
          <p className="font-sign text-2xl tracking-[-0.03em]">Drop a file here</p>
          <p className="mt-2 text-sm text-muted">CSV, Excel (.xlsx), {kind === "people" ? "contacts (.vcf), " : ""}or JSON, up to {MAX_ROWS.toLocaleString()} rows.</p>
          <button type="button" onClick={() => input.current?.click()} disabled={reading} className={`${buttonClass} mt-4`}>
            {reading ? "Reading…" : "Choose a file"}
          </button>
          <input
            ref={input}
            type="file"
            accept=".csv,.tsv,.txt,.tab,.xlsx,.vcf,.vcard,.json,.jsonl,text/csv,text/plain,text/vcard,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) onFile(file);
            }}
          />
        </div>

        <div>
          <label htmlFor="import-paste" className={labelClass}>
            Or paste rows straight from a spreadsheet
          </label>
          <textarea
            id="import-paste"
            value={pasted}
            onChange={(event) => setPasted(event.target.value)}
            rows={6}
            placeholder={kind === "people" ? "Name\tEmail\tCompany\nJane Doe\tjane@acmebakery.ca\tAcme Bakery" : "Name\tWebsite\nAcme Bakery\tacmebakery.ca"}
            className={`${fieldClass} font-mono text-xs`}
          />
          <button type="button" onClick={() => onPaste(pasted)} disabled={!pasted.trim() || reading} className={`${ghostClass} mt-2`}>
            Use pasted rows
          </button>
        </div>

        {error ? (
          <p role="alert" className="border-l-2 border-lacquer pl-3 text-sm text-lacquer">
            {error}
          </p>
        ) : null}

        <div className="text-sm leading-6 text-muted">
          <p className={kickerClass}>Where to get a file</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Excel, Google Sheets, Numbers: use the file as is (.xlsx), or File → Download / Export → CSV.</li>
            <li>Google Contacts: Export → Google CSV. iPhone or Mac Contacts: select contacts → Export vCard.</li>
            <li>Outlook, HubSpot, Pipedrive, Salesforce, LinkedIn: their export to CSV works as it comes.</li>
            <li>Another MusterLog book: Settings → Download my data gives JSON this page reads.</li>
          </ul>
        </div>
      </div>

      <FieldGuide kind={kind} />
    </div>
  );
}

function FieldGuide({ kind }: { kind: ImportKind }) {
  return (
    <aside className="self-start border border-line p-5">
      <p className={kickerClass}>What MusterLog keeps for {WORDS[kind].many === "people" ? "a person" : "an organization"}</p>
      <dl className="mt-3 divide-y divide-line text-sm">
        {fieldsFor(kind).map((field) => (
          <div key={field.key} className="py-2">
            <dt className="flex items-baseline justify-between gap-3">
              <span className="font-medium">{field.label}</span>
              <span className="truncate font-mono text-[11px] text-muted">{field.example}</span>
            </dt>
            <dd className="mt-0.5 text-xs leading-5 text-muted">{field.stores}</dd>
          </div>
        ))}
        <div className="py-2">
          <dt className="font-medium">Everything else</dt>
          <dd className="mt-0.5 text-xs leading-5 text-muted">
            Kept as a note on the record, one line per column (&ldquo;City: Toronto&rdquo;), so nothing in your file is lost.
          </dd>
        </div>
      </dl>
      <p className="mt-3 text-xs leading-5 text-muted">
        Column names do not have to match: &ldquo;E-mail Address&rdquo;, &ldquo;Company Name&rdquo;, and &ldquo;Mobile&rdquo; are recognized, and you
        can change any match before importing.
      </p>
      <button type="button" onClick={() => downloadTemplate(kind)} className="mt-3 text-sm underline underline-offset-4 hover:text-lacquer">
        Download a sample CSV
      </button>
    </aside>
  );
}

function Review({ kind, source, onBack }: { kind: ImportKind; source: Source; onBack: () => void }) {
  const [header, setHeader] = useState(source.sheet.firstRowIsHeader);
  const table = useMemo(() => toTable(source.sheet, header), [source.sheet, header]);
  const guessed = useMemo(() => guessTargets(kind, table.headers, table.records.slice(0, 200)), [kind, table]);
  const [picked, setPicked] = useState<{ header: boolean; targets: ColumnTarget[] } | null>(null);
  const targets = picked && picked.header === header ? picked.targets : guessed;
  const [duplicates, setDuplicates] = useState<DuplicateMode>("fill");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [result, setResult] = useState<{ summary: ImportSummary; error: string | null } | null>(null);

  const fields = fieldsFor(kind);
  const tooMany = table.records.length > MAX_ROWS;
  const rows = useMemo(() => rawRows(table.headers, table.records, targets, table.rowNumbers), [table, targets]);
  const checked = useMemo(() => rows.map((row) => (kind === "people" ? normalizePerson(row) : normalizeOrganization(row))), [rows, kind]);
  const ready = checked.filter((row) => row.ok).length;
  const failing = checked.filter((row) => !row.ok);
  const hasName =
    kind === "people"
      ? targets.some((target) => target === "name" || target === "firstName" || target === "lastName" || target === "email")
      : targets.some((target) => target === "name" || target === "domain");

  async function run() {
    const parts = batches(rows);
    let summary = emptySummary();
    setProgress({ done: 0, total: rows.length });
    let sent = 0;
    for (const [index, part] of parts.entries()) {
      const response = await importBatch({ kind, rows: part, duplicates, source: source.name, last: index === parts.length - 1 }).catch(
        () => ({ error: "The connection dropped. Rows before this point were imported." }),
      );
      if ("error" in response) {
        setResult({ summary, error: `${response.error} ${sent ? `The first ${sent.toLocaleString()} rows were imported.` : ""}`.trim() });
        setProgress(null);
        return;
      }
      summary = addSummary(summary, response);
      sent += part.length;
      setProgress({ done: sent, total: rows.length });
    }
    setResult({ summary, error: null });
    setProgress(null);
  }

  if (result) return <Done kind={kind} result={result} onAgain={onBack} />;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <p className="text-sm text-muted">
          {source.name ? <span className="font-medium text-ink">{source.name}</span> : "Pasted rows"} · {source.sheet.format} ·{" "}
          {table.records.length.toLocaleString()} rows · {table.headers.length} columns
        </p>
        <button type="button" onClick={onBack} disabled={!!progress} className="text-sm text-muted hover:text-ink">
          ← Choose another file
        </button>
      </div>

      {tooMany ? (
        <p role="alert" className="border-l-2 border-lacquer pl-3 text-sm text-lacquer">
          This has {table.records.length.toLocaleString()} rows. Import up to {MAX_ROWS.toLocaleString()} at a time: split the file and import each part.
        </p>
      ) : null}

      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-sign text-2xl tracking-[-0.03em]">Match your columns</h2>
            <p className="mt-1 text-sm text-muted">We guessed from the column names and values. Change anything that is wrong.</p>
          </div>
          {!source.sheet.headerFixed ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={header} onChange={(event) => setHeader(event.target.checked)} />
              First row is column names
            </label>
          ) : null}
        </div>
        <div className="overflow-x-auto border-y border-line">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className={tableHeadClass}>
              <tr>
                <th className="py-3 pr-4 font-normal">Column in your file</th>
                <th className="py-3 pr-4 font-normal">Examples</th>
                <th className="py-3 font-normal">Goes to</th>
              </tr>
            </thead>
            <tbody>
              {table.headers.map((name, column) => {
                const examples = table.records
                  .map((record) => record[column])
                  .filter(Boolean)
                  .slice(0, 3);
                return (
                  <tr key={column} className={`border-t border-line ${targets[column] === "skip" ? "text-muted" : ""}`}>
                    <td className="py-2 pr-4 align-top font-medium">{name}</td>
                    <td className="max-w-[18rem] py-2 pr-4 align-top text-xs text-muted">
                      {examples.length ? examples.map((value, index) => <span key={index} className="block truncate">{value}</span>) : "(empty)"}
                    </td>
                    <td className="py-2 align-top">
                      <select
                        aria-label={`What ${name} goes to`}
                        value={targets[column]}
                        disabled={!!progress}
                        onChange={(event) => setPicked({ header, targets: retarget(targets, column, event.target.value as ColumnTarget) })}
                        className={`${fieldClass} max-w-56 py-1.5`}
                      >
                        {fields.map((field) => (
                          <option key={field.key} value={field.key}>
                            {field.label}
                          </option>
                        ))}
                        <option value="note">Add to the note</option>
                        <option value="skip">Don&apos;t import</option>
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!hasName ? (
          <p role="alert" className="mt-3 text-sm text-lacquer">
            {kind === "people"
              ? "Pick a column for Name (or First name and Last name, or Email) so each person has a name."
              : "Pick a column for Name (or Website) so each organization has a name."}
          </p>
        ) : null}
      </section>

      <section>
        <h2 className="font-sign text-2xl tracking-[-0.03em]">Preview</h2>
        <Preview kind={kind} checked={checked} />
        {failing.length ? (
          <p className="mt-2 text-sm text-muted">
            {failing.length.toLocaleString()} {failing.length === 1 ? "row" : "rows"} will be left out (no name): row{" "}
            {failing
              .slice(0, 8)
              .map((row) => (row.ok ? "" : row.line))
              .join(", ")}
            {failing.length > 8 ? "…" : ""}
          </p>
        ) : null}
      </section>

      <section className="flex flex-wrap items-end gap-4 border-t border-ink pt-6">
        <div>
          <label htmlFor="import-duplicates" className={labelClass}>
            When a {WORDS[kind].one} is already on the book ({kind === "people" ? "same email, or same name" : "same website, or same name"})
          </label>
          <select
            id="import-duplicates"
            value={duplicates}
            disabled={!!progress}
            onChange={(event) => setDuplicates(event.target.value as DuplicateMode)}
            className={`${fieldClass} max-w-80`}
          >
            {DUPLICATE_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {DUPLICATE_LABELS[mode]}
              </option>
            ))}
          </select>
        </div>
        <button type="button" onClick={run} disabled={!!progress || !ready || !hasName || tooMany} className={buttonClass}>
          {progress ? `Importing ${progress.done.toLocaleString()} of ${progress.total.toLocaleString()}…` : `Import ${plural(ready, kind)}`}
        </button>
      </section>
      {progress ? (
        <div className="h-1.5 w-full bg-line" aria-hidden>
          <div className="h-full bg-lacquer transition-all" style={{ width: `${Math.round((progress.done / Math.max(progress.total, 1)) * 100)}%` }} />
        </div>
      ) : null}
    </div>
  );
}

function Preview({ kind, checked }: { kind: ImportKind; checked: ReturnType<typeof normalizePerson | typeof normalizeOrganization>[] }) {
  const sample = checked.filter((row) => row.ok).slice(0, 8);
  if (!sample.length) return <p className="mt-2 text-sm text-muted">No rows are ready yet.</p>;
  const columns =
    kind === "people"
      ? (["name", "email", "phone", "title", "organization", "organizationDomain"] as const)
      : (["name", "domain", "industry"] as const);
  const labels: Record<string, string> = {
    name: "Name",
    email: "Email",
    phone: "Phone",
    title: "Title",
    organization: "Organization",
    organizationDomain: "Website",
    domain: "Website",
    industry: "Industry",
  };
  return (
    <div className="mt-3 overflow-x-auto border-y border-line">
      <table className="w-full min-w-[40rem] text-left text-sm">
        <thead className={tableHeadClass}>
          <tr>
            <th className="py-3 pr-3 font-normal">Row</th>
            {columns.map((column) => (
              <th key={column} className="py-3 pr-3 font-normal">
                {labels[column]}
              </th>
            ))}
            <th className="py-3 font-normal">Note</th>
          </tr>
        </thead>
        <tbody>
          {sample.map((entry) => {
            if (!entry.ok) return null;
            const row = entry.row as unknown as Record<string, string | number | null>;
            return (
              <tr key={entry.row.line} className="border-t border-line">
                <td className="py-2 pr-3 font-mono text-[11px] text-muted">{entry.row.line}</td>
                {columns.map((column) => (
                  <td key={column} className="max-w-[14rem] truncate py-2 pr-3">
                    {row[column] ?? <span className="text-muted">—</span>}
                  </td>
                ))}
                <td className="max-w-[16rem] truncate py-2 text-xs text-muted" title={entry.row.note ?? ""}>
                  {entry.row.note ? entry.row.note.split("\n").join(" · ") : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Done({ kind, result, onAgain }: { kind: ImportKind; result: { summary: ImportSummary; error: string | null }; onAgain: () => void }) {
  const { summary, error } = result;
  const lines = [
    [summary.created, `added`],
    [summary.updated, `already on the book, updated`],
    [summary.unchanged, `already on the book, nothing new`],
    [summary.skipped, `already on the book, left as they were`],
    [summary.merged, `rows were repeats in the file and were combined`],
  ] as const;
  return (
    <div className="max-w-2xl space-y-6">
      <h2 className="font-sign text-[2rem] leading-none tracking-[-0.03em]">{error ? "Import stopped" : "Import finished"}</h2>
      {error ? (
        <p role="alert" className="border-l-2 border-lacquer pl-3 text-sm text-lacquer">
          {error}
        </p>
      ) : null}
      <ul className="divide-y divide-line border-y border-line text-sm">
        {lines
          .filter(([count], index) => count > 0 || index === 0)
          .map(([count, label]) => (
            <li key={label} className="flex justify-between gap-4 py-2">
              <span>{label === "added" ? `${WORDS[kind].many.charAt(0).toUpperCase()}${WORDS[kind].many.slice(1)} added` : label}</span>
              <span className="font-mono">{count.toLocaleString()}</span>
            </li>
          ))}
        {summary.organizationsCreated ? (
          <li className="flex justify-between gap-4 py-2">
            <span>Organizations added for them</span>
            <span className="font-mono">{summary.organizationsCreated.toLocaleString()}</span>
          </li>
        ) : null}
      </ul>
      {summary.problems.length ? (
        <div>
          <p className={kickerClass}>Left out</p>
          <ul className="mt-2 space-y-1 text-sm text-muted">
            {summary.problems.slice(0, 50).map((problem, index) => (
              <li key={index}>
                Row {problem.line}: {problem.reason}
              </li>
            ))}
            {summary.problems.length > 50 ? <li>…and {(summary.problems.length - 50).toLocaleString()} more</li> : null}
          </ul>
        </div>
      ) : null}
      <p className="text-sm text-muted">Each new record notes where it came from, and extra columns are in its notes.</p>
      <div className="flex flex-wrap gap-3">
        <Link href={WORDS[kind].list} className={buttonClass}>
          Go to {WORDS[kind].many}
        </Link>
        <button type="button" onClick={onAgain} className={ghostClass}>
          Import another file
        </button>
      </div>
    </div>
  );
}
