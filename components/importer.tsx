"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { beginImport, importBatch } from "@/lib/actions";
import { UndoButton } from "@/components/import-history";
import {
  BATCH_BYTES,
  BATCH_ROWS,
  DEAL_KEYS,
  DUPLICATE_LABELS,
  DUPLICATE_MODES,
  MAX_FILE_BYTES,
  MAX_ROWS,
  addBookSummaries,
  emptyBookSummary,
  fieldsFor,
  guessTargets,
  rawRows,
  retarget,
  templateCsv,
  type BookSummary,
  type ColumnTarget,
  type DuplicateMode,
  type FieldKey,
  type RawRow,
  normalizeHeader,
} from "@/lib/import-fields";
import {
  MAX_NEW_STAGES,
  dealBoard,
  initialLayout,
  defaultStagePick,
  newStageName,
  newStageValue,
  normalizeRow,
  resolveStage,
  stageKey,
  type StageOption,
  type UnifiedRow,
} from "@/lib/import-deals";
import { decodeText, parseByName, parseText, toTable, type Sheet } from "@/lib/import-parse";
import { parseXlsx } from "@/lib/import-xlsx";
import { readFromCrm } from "@/lib/integration-actions";
import { money } from "@/lib/format";
import type { PipelineKind } from "@/lib/types";
import { buttonClass, fieldClass, ghostClass, kickerClass, labelClass, tableHeadClass } from "@/components/ui";

/** stageOrder: the CRM's own stage order, when the source is a CRM. */
type Source = { id: number; name: string; sheet: Sheet; stageOrder?: string[] };
type Progress = { done: number; total: number };

const FIELDS = fieldsFor("all");
const GROUPS: { label: string; keys: FieldKey[] }[] = [
  { label: "Person", keys: ["name", "firstName", "lastName", "email", "phone", "title"] },
  { label: "Organization", keys: ["organization", "organizationDomain", "industry"] },
  { label: "Deal", keys: ["dealTitle", "dealValue", "board", "stage", "status", "nextStep", "nextStepDue", "createdDate", "lastActivity"] },
];
const BOARD_NAMES: Record<PipelineKind, string> = { sales: "Sales", onboarding: "Onboarding" };

function fieldLabel(key: FieldKey) {
  return FIELDS.find((field) => field.key === key)?.label ?? key;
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

async function readFile(file: File): Promise<Sheet> {
  const name = file.name.toLowerCase();
  if (file.size > MAX_FILE_BYTES) throw new Error("That file is over 5 MB. Split it into smaller files.");
  if (name.endsWith(".xls")) throw new Error("Old Excel files (.xls) cannot be read. In Excel, save it as .xlsx or CSV.");
  if (name.endsWith(".numbers")) throw new Error("Numbers files cannot be read. In Numbers, use File → Export To → CSV.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (name.endsWith(".xlsx") || (bytes[0] === 0x50 && bytes[1] === 0x4b)) return parseXlsx(bytes);
  return parseByName("all", file.name, decodeText(bytes));
}

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([templateCsv("all")], { type: "text/csv" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "musterlog-import-template.csv";
  link.click();
  URL.revokeObjectURL(url);
}

export function Importer({ stages, board, boardDeals }: { stages: StageOption[]; board: PipelineKind; boardDeals: Record<PipelineKind, number> }) {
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

  if (source) return <Review key={source.id} source={source} stages={stages} boardDeals={boardDeals} initialBoard={board} onBack={() => setSource(null)} />;

  return (
    <Choose
      error={error}
      reading={reading}
      onFile={(file) => open(async () => ({ name: file.name, sheet: await readFile(file) }))}
      onCrm={(crm, token) =>
        open(async () => {
          const result = await readFromCrm(crm, token);
          if (!result.ok) throw new Error(result.error);
          return {
            name: `${result.sheet.format} (${result.counts.people} people, ${result.counts.organizations} organizations, ${result.counts.deals} deals)`,
            sheet: result.sheet,
            stageOrder: result.stageOrder,
          };
        })
      }
      onPaste={(text) =>
        open(async () => ({
          name: "",
          sheet: text.trimStart().startsWith("BEGIN:VCARD") || /^[[{]/.test(text.trim()) ? parseByName("all", "", text) : parseText("all", text, "pasted text"),
        }))
      }
    />
  );
}

const CRM_HELP = {
  pipedrive: "In Pipedrive: your avatar → Personal preferences → API → copy your personal API token.",
  hubspot:
    "In HubSpot: Settings → Integrations → Private apps (or Development → Legacy apps) → create an app with read access to contacts, companies, and deals → copy its access token.",
} as const;

function Choose({
  error,
  reading,
  onFile,
  onPaste,
  onCrm,
}: {
  error: string | null;
  reading: boolean;
  onFile: (file: File) => void;
  onPaste: (text: string) => void;
  onCrm: (crm: "pipedrive" | "hubspot", token: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [pasted, setPasted] = useState("");
  const [crm, setCrm] = useState<"pipedrive" | "hubspot">("pipedrive");
  const [crmToken, setCrmToken] = useState("");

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
          className={`relative border-2 border-dashed p-8 text-center ${dragging ? "border-lacquer bg-quiet" : "border-line"}`}
        >
          <p className="font-sign text-2xl tracking-[-0.03em]">Drop a file here</p>
          <p className="mt-2 text-sm text-muted">CSV, Excel (.xlsx), contacts (.vcf), or JSON, up to {MAX_ROWS.toLocaleString()} rows.</p>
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
            placeholder={"Name\tEmail\tCompany\tDeal\tValue\tStage\nJane Doe\tjane@acmebakery.ca\tAcme Bakery\tSpring catering\t1200\tProposal"}
            className={`${fieldClass} font-mono text-xs`}
          />
          <button type="button" onClick={() => onPaste(pasted)} disabled={!pasted.trim() || reading} className={`${ghostClass} mt-2`}>
            Use pasted rows
          </button>
        </div>

        <form
          id="from-crm"
          className="border border-line bg-paper-2 p-5"
          onSubmit={(event) => {
            event.preventDefault();
            onCrm(crm, crmToken);
            setCrmToken("");
          }}
        >
          <p className={kickerClass}>Or read straight from another CRM</p>
          <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="CRM">
            {(["pipedrive", "hubspot"] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={crm === option}
                onClick={() => setCrm(option)}
                className={`border px-3 py-1.5 text-sm ${crm === option ? "border-ink bg-paper text-ink" : "border-line text-muted hover:text-ink"}`}
              >
                {option === "pipedrive" ? "Pipedrive" : "HubSpot"}
              </button>
            ))}
          </div>
          <p className="mt-3 text-sm leading-6 text-muted">{CRM_HELP[crm]}</p>
          <label htmlFor="crm-token" className={`${labelClass} mt-3`}>
            {crm === "pipedrive" ? "Pipedrive API token" : "HubSpot access token"}
          </label>
          <input
            id="crm-token"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={crmToken}
            onChange={(event) => setCrmToken(event.target.value)}
            className={`${fieldClass} font-mono text-xs`}
          />
          <button type="submit" disabled={!crmToken.trim() || reading} className={`${ghostClass} mt-2`}>
            {reading ? "Reading…" : `Read from ${crm === "pipedrive" ? "Pipedrive" : "HubSpot"}`}
          </button>
          <p className="mt-2 text-[11px] leading-5 text-muted">
            The token is used once to read people, organizations, deals, and stages. It is not saved, and nothing is written back. You see a
            preview before anything is imported.
          </p>
        </form>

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
            <li>Pipedrive, HubSpot: read them straight above, or export deals to CSV; people and companies come with them.</li>
            <li>
              Salesforce: run an Opportunities report with Account Name, Opportunity Name, Amount, Stage, Close Date, and the contact&apos;s name and
              email, then Export → Details Only → CSV. Contacts and Accounts exports work too.
            </li>
            <li>Outlook and LinkedIn: their contacts export to CSV works as it comes.</li>
            <li>Another MusterLog book: Settings → Download my data gives JSON this page reads, deals and all.</li>
          </ul>
        </div>
      </div>

      <FieldGuide />
    </div>
  );
}

function FieldGuide() {
  return (
    <aside className="self-start border border-line p-5">
      <p className={kickerClass}>One row can be a person, an organization, a deal, or all three</p>
      {GROUPS.map((group) => (
        <div key={group.label} className="mt-4">
          <p className="text-sm font-medium">{group.label}</p>
          <dl className="mt-1 divide-y divide-line text-sm">
            {group.keys.map((key) => {
              const field = FIELDS.find((candidate) => candidate.key === key)!;
              return (
                <div key={key} className="py-1.5">
                  <dt className="flex items-baseline justify-between gap-3">
                    <span>{field.label}</span>
                    <span className="truncate font-mono text-[11px] text-muted">{field.example}</span>
                  </dt>
                  <dd className="mt-0.5 text-xs leading-5 text-muted">{field.stores}</dd>
                </div>
              );
            })}
          </dl>
        </div>
      ))}
      <p className="mt-4 text-xs leading-5 text-muted">
        Anything else is kept as a note on the record, one line per column (&ldquo;City: Toronto&rdquo;), so nothing in your file is lost.
      </p>
      <p className="mt-3 text-xs leading-5 text-muted">
        Your column headings can be called anything. MusterLog recognizes common ones like &ldquo;E-mail Address&rdquo;, &ldquo;Company Name&rdquo;, and
        &ldquo;Deal Stage&rdquo;, and you can change any match before importing.
      </p>
      <button type="button" onClick={downloadTemplate} className="mt-3 text-sm underline underline-offset-4 hover:text-lacquer">
        Download a template
      </button>
    </aside>
  );
}

function Review({
  source,
  stages,
  boardDeals,
  initialBoard,
  onBack,
}: {
  source: Source;
  stages: StageOption[];
  boardDeals: Record<PipelineKind, number>;
  initialBoard: PipelineKind;
  onBack: () => void;
}) {
  const [header, setHeader] = useState(source.sheet.firstRowIsHeader);
  const table = useMemo(() => toTable(source.sheet, header), [source.sheet, header]);
  const guessed = useMemo(() => guessTargets("all", table.headers, table.records.slice(0, 200)), [table]);
  const [picked, setPicked] = useState<{ header: boolean; targets: ColumnTarget[] } | null>(null);
  const targets = picked && picked.header === header ? picked.targets : guessed;
  const [duplicates, setDuplicates] = useState<DuplicateMode>("fill");
  const [dealsOn, setDealsOn] = useState(true);
  const [board, setBoard] = useState<PipelineKind>(initialBoard);
  const [stagePicks, setStagePicks] = useState<Record<string, string>>({});
  // "Use the stages from your file": null until the person changes it (then on when the board is empty).
  const [useFileChoice, setUseFileChoice] = useState<boolean | null>(null);
  const [layoutOrder, setLayoutOrder] = useState<Record<PipelineKind, string[] | null>>({ sales: null, onboarding: null });
  const [progress, setProgress] = useState<Progress | null>(null);
  const [result, setResult] = useState<{ summary: BookSummary; error: string | null; importId: string | null } | null>(null);

  const tooMany = table.records.length > MAX_ROWS;
  const hasDealColumns = targets.some((target) => (DEAL_KEYS as ColumnTarget[]).includes(target));
  const withDeals = hasDealColumns && dealsOn;
  const rows = useMemo(() => rawRows(table.headers, table.records, targets, table.rowNumbers), [table, targets]);
  const checked = useMemo(() => rows.map((row) => normalizeRow(row, withDeals)), [rows, withDeals]);
  const ready = checked.flatMap((entry) => (entry.ok ? [entry.row] : []));
  const failing = checked.filter((entry) => !entry.ok);
  const hasName = targets.some((target) => ["name", "firstName", "lastName", "email", "organization", "organizationDomain"].includes(target));
  const boardColumn = targets.includes("board");

  // The distinct stages the file names, per board, with the book's stage each goes to.
  const fileStages = useMemo(() => {
    const found = new Map<string, { key: string; board: PipelineKind; label: string; count: number }>();
    for (const row of ready) {
      if (!row.deal || row.deal.status === "won" || row.deal.status === "lost") continue;
      const where = dealBoard(row.deal, board);
      const key = stageKey(where, row.deal.stage);
      const entry = found.get(key) ?? { key, board: where, label: row.deal.stage, count: 0 };
      entry.count += 1;
      found.set(key, entry);
    }
    return [...found.values()].sort((a, b) => a.board.localeCompare(b.board) || b.count - a.count);
  }, [ready, board]);
  // A file stage with no stage of that name on the board gets a new stage by default (up to
  // MAX_NEW_STAGES); the rest of the picks are the person's or the best match.
  // The file's stages for the chosen board, in the order the board would take.
  const boardEmpty = (boardDeals[board] ?? 0) === 0;
  const useFile = boardEmpty && (useFileChoice ?? true) && fileStages.some((entry) => entry.board === board && entry.label);
  const suggestedLayout = useMemo(
    () => initialLayout(fileStages.filter((entry) => entry.board === board), source.stageOrder),
    [fileStages, board, source.stageOrder],
  );
  const layout = useMemo(() => {
    const chosen = layoutOrder[board];
    if (!chosen) return suggestedLayout;
    // Keep the person's order, dropping names no longer in the file and adding new ones at the end.
    const kept = chosen.filter((name) => suggestedLayout.includes(name));
    return [...kept, ...suggestedLayout.filter((name) => !kept.includes(name))];
  }, [layoutOrder, board, suggestedLayout]);
  const removedStages = useFile
    ? stages.filter((stage) => stage.board === board && stage.kind === "open" && !layout.some((name) => normalizeHeader(name) === normalizeHeader(stage.name)))
    : [];
  function moveLayout(index: number, step: -1 | 1) {
    const next = [...layout];
    const target = index + step;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setLayoutOrder({ ...layoutOrder, [board]: next });
  }

  const stageMap = useMemo(() => {
    const picks: Record<string, string> = {};
    let fresh = 0;
    for (const entry of fileStages) {
      const chosen = stagePicks[entry.key];
      let pick = chosen ?? defaultStagePick(entry.label, entry.board, stages);
      if (!chosen && newStageName(pick)) {
        fresh += 1;
        if (fresh > MAX_NEW_STAGES) pick = stages.find((stage) => stage.board === entry.board && stage.kind === "open")?.id ?? "";
      }
      picks[entry.key] = pick;
    }
    return picks;
  }, [fileStages, stagePicks, stages]);
  // What the preview shows when the board takes the file's stages: each name to the stage of that name
  // (or a new one), and deals with no stage to the first. The server works this out again itself.
  const previewMap = useMemo(() => {
    if (!useFile) return stageMap;
    const picks = { ...stageMap };
    const own = stages.filter((stage) => stage.board === board);
    for (const name of layout) {
      const same = own.find((stage) => normalizeHeader(stage.name) === normalizeHeader(name));
      picks[stageKey(board, name)] = same?.id ?? newStageValue(name);
    }
    if (layout[0]) picks[stageKey(board, "")] = picks[stageKey(board, layout[0])];
    return picks;
  }, [useFile, stageMap, stages, board, layout]);
  const newStages = Object.values(stageMap).filter((pick) => newStageName(pick)).length;

  const counts = useMemo(() => {
    const people = new Set<string>();
    const organizations = new Set<string>();
    let deals = 0;
    for (const row of ready) {
      if (row.person) people.add(row.person.email ?? row.person.name.toLowerCase());
      if (row.organization) organizations.add(row.organization.domain ?? row.organization.name.toLowerCase());
      if (row.deal) deals += 1;
    }
    return { people: people.size, organizations: organizations.size, deals };
  }, [ready]);

  async function run() {
    const parts = batches(rows);
    let summary = emptyBookSummary();
    setProgress({ done: 0, total: rows.length });
    const opened = await beginImport(source.name).catch(() => ({ error: "The connection dropped. Nothing was imported." }));
    if ("error" in opened) {
      setResult({ summary, error: opened.error, importId: null });
      setProgress(null);
      return;
    }
    let sent = 0;
    for (const [index, part] of parts.entries()) {
      const response = await importBatch({
        importId: opened.importId,
        rows: part,
        duplicates,
        source: source.name,
        deals: withDeals ? { board, stageMap, layout: useFile ? layout : null } : null,
        last: index === parts.length - 1,
      }).catch(() => ({ error: "The connection dropped. Rows before this point were imported." }));
      if ("error" in response) {
        setResult({ summary, error: `${response.error} ${sent ? `The first ${sent.toLocaleString()} rows were imported.` : ""}`.trim(), importId: sent ? opened.importId : null });
        setProgress(null);
        return;
      }
      summary = addBookSummaries(summary, response);
      sent += part.length;
      setProgress({ done: sent, total: rows.length });
    }
    setResult({ summary, error: null, importId: opened.importId });
    setProgress(null);
  }

  if (result) return <Done result={result} onAgain={onBack} />;

  const what = [
    counts.people ? `${counts.people.toLocaleString()} ${counts.people === 1 ? "person" : "people"}` : null,
    counts.organizations ? `${counts.organizations.toLocaleString()} ${counts.organizations === 1 ? "organization" : "organizations"}` : null,
    counts.deals ? `${counts.deals.toLocaleString()} ${counts.deals === 1 ? "deal" : "deals"}` : null,
  ].filter(Boolean);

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
                        {GROUPS.map((group) => (
                          <optgroup key={group.label} label={group.label}>
                            {group.keys.map((key) => (
                              <option key={key} value={key}>
                                {group.label === "Person" ? fieldLabel(key) : `${group.label}: ${fieldLabel(key)}`}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                        <optgroup label="Other">
                          <option value="note">Add to the note</option>
                          <option value="skip">Don&apos;t import</option>
                        </optgroup>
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
            Pick a column for a person (Name, First and Last name, or Email) or an organization (Organization or Website).
          </p>
        ) : null}
      </section>

      {hasDealColumns ? (
        <section>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="font-sign text-2xl tracking-[-0.03em]">Deals</h2>
              <p className="mt-1 text-sm text-muted">
                This file has deals. Each goes on a board, linked to its organization and person. Importing does not send letters or run automations.
              </p>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={dealsOn} disabled={!!progress} onChange={(event) => setDealsOn(event.target.checked)} />
              Import deals
            </label>
          </div>
          {withDeals ? (
            <div className="mt-4 space-y-4">
              <div>
                <label htmlFor="import-board" className={labelClass}>
                  {boardColumn ? "Board for rows that do not say Sales or Onboarding" : "Board"}
                </label>
                <select
                  id="import-board"
                  value={board}
                  disabled={!!progress}
                  onChange={(event) => setBoard(event.target.value as PipelineKind)}
                  className={`${fieldClass} max-w-56`}
                >
                  <option value="sales">Sales</option>
                  <option value="onboarding">Onboarding</option>
                </select>
              </div>
              {fileStages.some((entry) => entry.board === board && entry.label) ? (
                <div className="border border-line bg-paper p-4">
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={useFile}
                      disabled={!boardEmpty || !!progress}
                      onChange={(event) => setUseFileChoice(event.target.checked)}
                    />
                    <span>
                      <span className="font-medium">Use the stages from your {source.stageOrder?.length ? "CRM" : "file"}</span>
                      <span className="block text-xs leading-5 text-muted">
                        {boardEmpty
                          ? `The ${BOARD_NAMES[board]} board's stages become these, in this order, followed by its closing stages. Undoing the import puts the board back.`
                          : `The ${BOARD_NAMES[board]} board already has deals, so its stages stay as they are. Match the file's stages to them below, or add new ones.`}
                      </span>
                    </span>
                  </label>
                  {useFile ? (
                    <>
                      <ol className="mt-3 divide-y divide-line border-y border-line text-sm">
                        {layout.map((name, index) => (
                          <li key={name} className="flex items-center gap-3 py-1.5">
                            <span className="w-5 font-mono text-[11px] text-muted">{index + 1}</span>
                            <span className="flex-1">{name}</span>
                            <span className="flex gap-1">
                              <button
                                type="button"
                                aria-label={`Move ${name} up`}
                                disabled={index === 0 || !!progress}
                                onClick={() => moveLayout(index, -1)}
                                className="px-1.5 text-muted hover:text-ink disabled:opacity-30"
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                aria-label={`Move ${name} down`}
                                disabled={index === layout.length - 1 || !!progress}
                                onClick={() => moveLayout(index, 1)}
                                className="px-1.5 text-muted hover:text-ink disabled:opacity-30"
                              >
                                ↓
                              </button>
                            </span>
                          </li>
                        ))}
                        <li className="py-1.5 pl-8 text-xs text-muted">
                          {stages
                            .filter((stage) => stage.board === board && stage.kind !== "open")
                            .sort((a, b) => a.position - b.position)
                            .map((stage) => stage.name)
                            .join(" · ")}
                        </li>
                      </ol>
                      <p className="mt-2 text-xs leading-5 text-muted">
                        {source.stageOrder?.length ? "In your CRM's order. " : "Your file does not say the order, so this is a guess: move them into place. "}
                        {removedStages.length
                          ? `${removedStages.map((stage) => stage.name).join(", ")} ${removedStages.length === 1 ? "is" : "are"} removed (unless an automation uses ${removedStages.length === 1 ? "it" : "them"}).`
                          : ""}
                      </p>
                    </>
                  ) : null}
                </div>
              ) : null}
              {fileStages.some((entry) => !(useFile && entry.board === board)) ? (
                <div className="overflow-x-auto border-y border-line">
                  <table className="w-full min-w-[32rem] text-left text-sm">
                    <thead className={tableHeadClass}>
                      <tr>
                        <th className="py-3 pr-4 font-normal">Stage in your file</th>
                        <th className="py-3 pr-4 font-normal">Deals</th>
                        <th className="py-3 font-normal">Goes to</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fileStages.filter((entry) => !(useFile && entry.board === board)).map((entry) => (
                        <tr key={entry.key} className="border-t border-line">
                          <td className="py-2 pr-4 align-top">
                            {entry.label ? <span className="font-medium">{entry.label}</span> : <span className="text-muted">(no stage)</span>}
                          </td>
                          <td className="py-2 pr-4 align-top font-mono text-xs text-muted">{entry.count.toLocaleString()}</td>
                          <td className="py-2 align-top">
                            <select
                              aria-label={`Where ${entry.label || "deals with no stage"} goes`}
                              value={stageMap[entry.key]}
                              disabled={!!progress}
                              onChange={(event) => setStagePicks({ ...stagePicks, [entry.key]: event.target.value })}
                              className={`${fieldClass} max-w-64 py-1.5`}
                            >
                              {entry.label ? (
                                <option value={newStageValue(entry.label)}>
                                  New stage: {BOARD_NAMES[entry.board]} → {newStageName(newStageValue(entry.label))}
                                </option>
                              ) : null}
                              {stages
                                .filter((stage) => stage.board === entry.board)
                                .sort((a, b) => a.position - b.position)
                                .map((stage) => (
                                  <option key={stage.id} value={stage.id}>
                                    {BOARD_NAMES[stage.board]} → {stage.name}
                                  </option>
                                ))}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
              <p className="text-xs leading-5 text-muted">
                {newStages && !useFile
                  ? `${newStages} new ${newStages === 1 ? "stage" : "stages"} will be added to the board, before Won and Lost (at most ${MAX_NEW_STAGES} per import; undoing the import removes them while they are empty). `
                  : ""}
                Won and lost deals go to the Won and Lost stages. A deal with no organization uses its person&apos;s, or their work email&apos;s
                domain, or else their name. Deals with the same name and organization as one on the board are treated as already on the book.
              </p>
            </div>
          ) : null}
        </section>
      ) : null}

      <section>
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="font-sign text-2xl tracking-[-0.03em]">Preview</h2>
          {what.length ? <p className="text-sm text-muted">In this file: {what.join(", ")}</p> : null}
        </div>
        <Preview rows={ready} withDeals={withDeals} board={board} stageMap={previewMap} stages={stages} />
        {failing.length ? (
          <p className="mt-2 text-sm text-muted">
            {failing.length.toLocaleString()} {failing.length === 1 ? "row" : "rows"} will be left out:{" "}
            {failing
              .slice(0, 6)
              .map((entry) => (entry.ok ? "" : `row ${entry.line} (${entry.reason.toLowerCase()})`))
              .join(", ")}
            {failing.length > 6 ? "…" : ""}
          </p>
        ) : null}
      </section>

      <section className="flex flex-wrap items-end gap-4 border-t border-ink pt-6">
        <div>
          <label htmlFor="import-duplicates" className={labelClass}>
            When something is already on the book (same email, website, or name)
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
        <button type="button" onClick={run} disabled={!!progress || !ready.length || !hasName || tooMany} className={buttonClass}>
          {progress
            ? `Importing ${progress.done.toLocaleString()} of ${progress.total.toLocaleString()}…`
            : `Import ${ready.length.toLocaleString()} ${ready.length === 1 ? "row" : "rows"}`}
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

function Preview({
  rows,
  withDeals,
  board,
  stageMap,
  stages,
}: {
  rows: UnifiedRow[];
  withDeals: boolean;
  board: PipelineKind;
  stageMap: Record<string, string>;
  stages: StageOption[];
}) {
  // Deals first when there are any, so the stage matching can be checked against real rows.
  const sample = (withDeals ? [...rows.filter((row) => row.deal), ...rows.filter((row) => !row.deal)] : rows).slice(0, 8);
  if (!sample.length) return <p className="mt-2 text-sm text-muted">No rows are ready yet.</p>;
  const dash = <span className="text-muted">—</span>;
  return (
    <div className="mt-3 overflow-x-auto border-y border-line">
      <table className="w-full min-w-[44rem] text-left text-sm">
        <thead className={tableHeadClass}>
          <tr>
            <th className="py-3 pr-3 font-normal">Row</th>
            <th className="py-3 pr-3 font-normal">Person</th>
            <th className="py-3 pr-3 font-normal">Organization</th>
            {withDeals ? (
              <>
                <th className="py-3 pr-3 font-normal">Deal</th>
                <th className="py-3 pr-3 font-normal">Goes to</th>
                <th className="py-3 pr-3 text-right font-normal">Value</th>
              </>
            ) : null}
            <th className="py-3 font-normal">Note</th>
          </tr>
        </thead>
        <tbody>
          {sample.map((row) => {
            const stage = row.deal ? resolveStage(row.deal, board, stageMap, stages) : null;
            return (
              <tr key={row.line} className="border-t border-line align-top">
                <td className="py-2 pr-3 font-mono text-[11px] text-muted">{row.line}</td>
                <td className="max-w-[12rem] py-2 pr-3">
                  {row.person ? (
                    <>
                      <span className="block truncate">{row.person.name}</span>
                      {row.person.email ? <span className="block truncate text-xs text-muted">{row.person.email}</span> : null}
                    </>
                  ) : (
                    dash
                  )}
                </td>
                <td className="max-w-[12rem] py-2 pr-3">
                  {row.organization ? (
                    <>
                      <span className="block truncate">{row.organization.name}</span>
                      {row.organization.domain && row.organization.domain !== row.organization.name ? (
                        <span className="block truncate text-xs text-muted">{row.organization.domain}</span>
                      ) : null}
                    </>
                  ) : row.deal ? (
                    <span className="text-xs text-muted">From the person</span>
                  ) : (
                    dash
                  )}
                </td>
                {withDeals ? (
                  <>
                    <td className="max-w-[12rem] truncate py-2 pr-3">{row.deal ? row.deal.title ?? <span className="text-muted">(organization&apos;s name)</span> : dash}</td>
                    <td className="py-2 pr-3 text-xs">{row.deal && stage ? `${BOARD_NAMES[stage.board]} → ${stage.name}${newStageName(stage.id) ? " (new)" : ""}` : dash}</td>
                    <td className="py-2 pr-3 text-right font-mono text-xs">
                      {row.deal?.valueCents != null && stage?.board === "sales" ? money(row.deal.valueCents) : dash}
                    </td>
                  </>
                ) : null}
                <td className="max-w-[14rem] truncate py-2 text-xs text-muted" title={row.note ?? ""}>
                  {row.deal?.nextStep ? `Next: ${row.deal.nextStep} · ` : ""}
                  {row.note ? row.note.split("\n").join(" · ") : row.deal?.nextStep ? "" : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Done({ result, onAgain }: { result: { summary: BookSummary; error: string | null; importId: string | null }; onAgain: () => void }) {
  const { summary, error, importId } = result;
  const kinds = [
    { label: "People", counts: summary.people, href: "/people" },
    { label: "Organizations", counts: summary.organizations, href: "/organizations" },
    { label: "Deals", counts: summary.deals, href: "/sales" },
  ];
  const touched = kinds.filter(({ counts }) => counts.created + counts.updated + counts.unchanged + counts.skipped > 0);
  // Deals are what most imports are for: go to the board when there are any.
  const first = [...touched].reverse().find((kind) => kind.counts.created) ?? touched[touched.length - 1] ?? kinds[0];
  return (
    <div className="max-w-2xl space-y-6">
      <h2 className="font-sign text-[2rem] leading-none tracking-[-0.03em]">{error ? "Import stopped" : "Import finished"}</h2>
      {error ? (
        <p role="alert" className="border-l-2 border-lacquer pl-3 text-sm text-lacquer">
          {error}
        </p>
      ) : null}
      <table className="w-full border-y border-line text-left text-sm">
        <thead className={tableHeadClass}>
          <tr>
            <th className="py-2 pr-3 font-normal" />
            <th className="py-2 pr-3 text-right font-normal">Added</th>
            <th className="py-2 pr-3 text-right font-normal">Updated</th>
            <th className="py-2 pr-3 text-right font-normal">Already there</th>
            <th className="py-2 text-right font-normal">Left as they were</th>
          </tr>
        </thead>
        <tbody>
          {(touched.length ? touched : kinds.slice(0, 1)).map(({ label, counts }) => (
            <tr key={label} className="border-t border-line font-mono">
              <td className="py-2 pr-3 font-sans">{label}</td>
              <td className="py-2 pr-3 text-right">{counts.created.toLocaleString()}</td>
              <td className="py-2 pr-3 text-right">{counts.updated.toLocaleString()}</td>
              <td className="py-2 pr-3 text-right">{counts.unchanged.toLocaleString()}</td>
              <td className="py-2 text-right">{counts.skipped.toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {summary.nextActions || summary.merged ? (
        <p className="text-sm text-muted">
          {summary.nextActions ? `${summary.nextActions.toLocaleString()} next ${summary.nextActions === 1 ? "step" : "steps"} added. ` : ""}
          {summary.merged ? `${summary.merged.toLocaleString()} repeated ${summary.merged === 1 ? "row was" : "rows were"} combined.` : ""}
        </p>
      ) : null}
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
      {importId ? <UndoButton importId={importId} /> : null}
      <div className="flex flex-wrap gap-3">
        <Link href={first.href} className={buttonClass}>
          Go to {first.label.toLowerCase()}
        </Link>
        <button type="button" onClick={onAgain} className={ghostClass}>
          Import another file
        </button>
      </div>
    </div>
  );
}
