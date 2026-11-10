/**
 * A small .xlsx reader: a zip central-directory walk, inflate through the platform's
 * DecompressionStream, and regex extraction of the few SpreadsheetML parts a data import
 * needs (workbook, shared strings, styles for dates, and sheets). No dependency.
 */

export type Sheet = { name: string; rows: string[][] };

const td = new TextDecoder();

type Entry = { name: string; method: number; compressedSize: number; offset: number };

function readEntries(bytes: Uint8Array): Map<string, Entry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--)
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new Error("This is not an .xlsx file");
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const out = new Map<string, Entry>();
  for (let i = 0; i < count; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error("The file is damaged");
    const method = view.getUint16(p + 10, true);
    const compressedSize = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const offset = view.getUint32(p + 42, true);
    const name = td.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    out.set(name, { name, method, compressedSize, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readEntry(bytes: Uint8Array, entry: Entry): Promise<string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const p = entry.offset;
  if (view.getUint32(p, true) !== 0x04034b50) throw new Error("The file is damaged");
  const nameLen = view.getUint16(p + 26, true);
  const extraLen = view.getUint16(p + 28, true);
  const start = p + 30 + nameLen + extraLen;
  const raw = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return td.decode(raw);
  if (entry.method === 8) return td.decode(await inflateRaw(raw));
  throw new Error("Unsupported compression in this file");
}

export function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (_, e: string) => {
    const lower = e.toLowerCase();
    if (lower === "lt") return "<";
    if (lower === "gt") return ">";
    if (lower === "amp") return "&";
    if (lower === "quot") return '"';
    if (lower === "apos") return "'";
    const code = lower.startsWith("#x")
      ? Number.parseInt(lower.slice(2), 16)
      : Number(lower.slice(1));
    return Number.isFinite(code) ? String.fromCodePoint(code) : "";
  });
}

const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return m ? unescapeXml(m[1]!) : null;
};

/** Text of every <t> in a string item, so rich-text runs join up. */
const textOf = (xml: string) =>
  [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1]!)).join("");

export function parseSharedStrings(xml: string): string[] {
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]!));
}

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

/** Which cell style indexes format numbers as dates. */
export function dateStyles(xml: string): Set<number> {
  const custom = new Map<number, string>();
  for (const m of xml.matchAll(/<numFmt\b[^>]*>/g)) {
    const id = Number(attr(m[0], "numFmtId"));
    const code = attr(m[0], "formatCode") ?? "";
    custom.set(id, code);
  }
  const out = new Set<number>();
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? "";
  let i = 0;
  for (const m of xfs.matchAll(/<xf\b[^>]*\/?>/g)) {
    const id = Number(attr(m[0], "numFmtId") ?? 0);
    const code = (custom.get(id) ?? "").replace(/"[^"]*"|\[[^\]]*\]/g, "");
    if (
      BUILTIN_DATE_FORMATS.has(id) ||
      /[dy]/i.test(code) ||
      (/m/i.test(code) && /[hs]/i.test(code))
    )
      out.add(i);
    i++;
  }
  return out;
}

const colIndex = (ref: string): number => {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, "")) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

function serialToIso(serial: number): string {
  const ms = Math.round((serial - 25569) * 86_400_000);
  const d = new Date(ms);
  const hasTime = Math.abs(serial % 1) > 1e-9;
  return hasTime ? d.toISOString() : d.toISOString().slice(0, 10);
}

export function parseSheet(
  xml: string,
  strings: string[],
  dates: Set<number>,
  maxRows = Number.POSITIVE_INFINITY,
): string[][] {
  const rows: string[][] = [];
  const data = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml)?.[1] ?? "";
  for (const rm of data.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b[^>]*\/>/g)) {
    if (rows.length >= maxRows) break;
    const rowIndex = Number(attr(rm[1] ?? "", "r") ?? rows.length + 1) - 1;
    while (rows.length < rowIndex) rows.push([]);
    const row: string[] = [];
    for (const cm of (rm[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = cm[1] ?? "";
      const body = cm[2] ?? "";
      const ref = attr(tag, "r");
      const idx = ref ? colIndex(ref) : row.length;
      const type = attr(tag, "t");
      const style = Number(attr(tag, "s") ?? 0);
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value = "";
      if (type === "s") value = strings[Number(v)] ?? "";
      else if (type === "inlineStr") value = textOf(body);
      else if (type === "str") value = unescapeXml(v ?? "");
      else if (type === "b") value = v === "1" ? "true" : "false";
      else if (type === "e") value = "";
      else if (v !== undefined) {
        const n = Number(v);
        value = dates.has(style) && Number.isFinite(n) ? serialToIso(n) : unescapeXml(v);
      }
      while (row.length < idx) row.push("");
      row[idx] = value;
    }
    rows.push(row);
  }
  while (rows.length && rows[rows.length - 1]!.every((c) => c === "")) rows.pop();
  return rows;
}

export async function readXlsx(
  input: ArrayBuffer | Uint8Array,
  options: { maxRows?: number } = {},
): Promise<Sheet[]> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const entries = readEntries(bytes);
  const get = async (name: string) => {
    const entry = entries.get(name);
    return entry ? readEntry(bytes, entry) : null;
  };
  const workbook = await get("xl/workbook.xml");
  if (!workbook) throw new Error("This is not an .xlsx workbook");
  const rels = (await get("xl/_rels/workbook.xml.rels")) ?? "";
  const targets = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], "Id");
    const target = attr(m[0], "Target");
    if (id && target) targets.set(id, target.replace(/^\/?xl\//, "").replace(/^\//, ""));
  }
  const strings = parseSharedStrings((await get("xl/sharedStrings.xml")) ?? "");
  const dates = dateStyles((await get("xl/styles.xml")) ?? "");
  const sheets: Sheet[] = [];
  for (const m of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const name = attr(m[0], "name") ?? `Sheet ${sheets.length + 1}`;
    const rid = attr(m[0], "r:id");
    const target = rid ? targets.get(rid) : null;
    const xml = target ? await get(`xl/${target}`) : null;
    if (!xml) continue;
    sheets.push({ name, rows: parseSheet(xml, strings, dates, options.maxRows) });
  }
  return sheets;
}
