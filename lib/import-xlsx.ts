// Reads the first sheet of an Excel .xlsx file in the browser, with no library: an .xlsx is a zip of
// XML files. Values come out as the text Excel shows for plain cells; formulas give their last result.
// Old binary .xls files are not read (the page asks for .xlsx or CSV instead).
import type { Sheet } from "@/lib/import-parse";

type Entry = { name: string; method: number; compressedSize: number; offset: number };

function u16(view: DataView, at: number) {
  return view.getUint16(at, true);
}

function u32(view: DataView, at: number) {
  return view.getUint32(at, true);
}

function zipEntries(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end-of-central-directory record sits in the last 64 KB + 22 bytes.
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65557); at -= 1) {
    if (u32(view, at) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end === -1) throw new Error("That file is not an Excel workbook (.xlsx).");
  const count = u16(view, end + 10);
  let at = u32(view, end + 16);
  const entries = new Map<string, Entry>();
  const decoder = new TextDecoder();
  for (let index = 0; index < count; index += 1) {
    if (u32(view, at) !== 0x02014b50) throw new Error("That workbook looks damaged.");
    const method = u16(view, at + 10);
    const compressedSize = u32(view, at + 20);
    const nameLength = u16(view, at + 28);
    const extraLength = u16(view, at + 30);
    const commentLength = u16(view, at + 32);
    const offset = u32(view, at + 42);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    entries.set(name, { name, method, compressedSize, offset });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return { view, entries };
}

async function inflate(data: Uint8Array) {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readEntry(bytes: Uint8Array, view: DataView, entry: Entry | undefined) {
  if (!entry) return null;
  const at = entry.offset;
  if (u32(view, at) !== 0x04034b50) throw new Error("That workbook looks damaged.");
  const start = at + 30 + u16(view, at + 26) + u16(view, at + 28);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return new TextDecoder().decode(data);
  if (entry.method === 8) return new TextDecoder().decode(await inflate(data));
  throw new Error("That workbook uses a compression this page cannot read. Save it as CSV instead.");
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function decodeXml(value: string) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, name: string) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    }
    return ENTITIES[name.toLowerCase()] ?? "";
  });
}

/** All the text runs inside one shared string or inline string, phonetic hints left out. */
function textRuns(xml: string) {
  const withoutPhonetic = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let out = "";
  for (const match of withoutPhonetic.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) out += decodeXml(match[1]);
  return out;
}

function columnIndex(reference: string) {
  const letters = reference.match(/^[A-Z]+/i)?.[0].toUpperCase() ?? "";
  let index = 0;
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
}

/** Turns sheet XML into rows of text, given the workbook's shared strings. */
export function sheetRows(sheetXml: string, shared: string[]) {
  const rows: string[][] = [];
  for (const rowMatch of sheetXml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const rowNumber = Number(rowMatch[1].match(/\br="(\d+)"/)?.[1] ?? rows.length + 1);
    const cells: string[] = [];
    let next = 0;
    for (const cellMatch of rowMatch[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attributes = cellMatch[1];
      const body = cellMatch[2] ?? "";
      const reference = attributes.match(/\br="([A-Z]+\d+)"/i)?.[1];
      const column = reference ? columnIndex(reference) : next;
      next = column + 1;
      const type = attributes.match(/\bt="(\w+)"/)?.[1] ?? "n";
      const raw = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let value = "";
      if (type === "s") value = shared[Number(raw)] ?? "";
      else if (type === "inlineStr") value = textRuns(body);
      else if (type === "b") value = raw === "1" ? "TRUE" : raw === "0" ? "FALSE" : "";
      else if (raw !== undefined) value = decodeXml(raw);
      if (column >= 0 && column < 200) cells[column] = value;
    }
    rows[rowNumber - 1] = Array.from(cells, (cell) => cell ?? "");
  }
  return Array.from(rows, (row) => row ?? []);
}

function resolveTarget(target: string) {
  const path = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== ".") parts.push(part);
  }
  return parts.join("/");
}

export async function parseXlsx(bytes: Uint8Array): Promise<Sheet> {
  const { view, entries } = zipEntries(bytes);
  const workbook = await readEntry(bytes, view, entries.get("xl/workbook.xml"));
  if (!workbook) throw new Error("That file is not an Excel workbook (.xlsx).");

  let sheetPath = "xl/worksheets/sheet1.xml";
  const firstSheet = workbook.match(/<sheet\b[^>]*\br:id="([^"]+)"/)?.[1];
  const rels = await readEntry(bytes, view, entries.get("xl/_rels/workbook.xml.rels"));
  if (firstSheet && rels) {
    for (const match of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
      if (match[1].match(/\bId="([^"]+)"/)?.[1] === firstSheet) {
        const target = match[1].match(/\bTarget="([^"]+)"/)?.[1];
        if (target) sheetPath = resolveTarget(target);
      }
    }
  }

  const sharedXml = await readEntry(bytes, view, entries.get("xl/sharedStrings.xml"));
  const shared = sharedXml ? [...sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) => textRuns(match[1])) : [];
  const sheetXml = await readEntry(bytes, view, entries.get(sheetPath));
  if (!sheetXml) throw new Error("The first sheet of that workbook is empty.");

  const rows = sheetRows(sheetXml, shared);
  // Sheets often start below a title row or two: begin at the first row with two or more values.
  const start = rows.findIndex((row) => row.filter((cell) => cell.trim()).length >= 2);
  const trimmed = start > 0 ? rows.slice(start) : rows;
  return { rows: trimmed, firstRowIsHeader: true, headerFixed: false, format: "Excel", firstRowNumber: Math.max(start, 0) + 1 };
}
