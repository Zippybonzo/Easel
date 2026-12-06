/** RFC 4180 CSV (and TSV) with quoted fields, embedded newlines and doubled quotes. */
export function parseDelimited(text: string, delimiter?: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const sep = delimiter ?? detectDelimiter(src);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
      i++;
      continue;
    }
    if (ch === sep) {
      row.push(field);
      field = "";
      i++;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += ch === "\r" && src[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += ch;
    i++;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

export function detectDelimiter(text: string): string {
  const sample = text.slice(0, 5000).split(/\r?\n/).slice(0, 10);
  const candidates = [",", "\t", ";", "|"];
  let best = ",";
  let bestScore = -1;
  for (const c of candidates) {
    const counts = sample.filter(Boolean).map((line) => line.split(c).length - 1);
    if (!counts.length) continue;
    const min = Math.min(...counts);
    const consistent = counts.every((x) => x === counts[0]);
    const score = min * (consistent ? 2 : 1);
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

const needsQuote = /[",\n\r]/;

export function csvCell(value: string): string {
  const v = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return needsQuote.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCsv(rows: string[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}

/** TSV for the clipboard: spreadsheets paste it into cells. */
export function toTsv(rows: string[][]): string {
  return rows
    .map((r) => r.map((v) => (/[\t\n"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join("\t"))
    .join("\n");
}

export function parseTsv(text: string): string[][] {
  if (!text.includes("\t") && !text.includes('"'))
    return text
      .replace(/\r?\n$/, "")
      .split(/\r?\n/)
      .map((l) => [l]);
  return parseDelimited(text.replace(/\r?\n$/, ""), "\t");
}

/** Normalises a header row: blank names get a column letter, duplicates a suffix. */
export function headerNames(row: string[]): string[] {
  const seen = new Map<string, number>();
  return row.map((raw, i) => {
    let name = raw.trim().slice(0, 120) || `Column ${i + 1}`;
    const count = seen.get(name.toLowerCase()) ?? 0;
    seen.set(name.toLowerCase(), count + 1);
    if (count) name = `${name} ${count + 1}`;
    return name;
  });
}

/** Flattens a JSON array of objects (or `{ data: [...] }`) into header + rows. */
export function jsonToRows(value: unknown): string[][] {
  let list: unknown = value;
  if (list && typeof list === "object" && !Array.isArray(list)) {
    const firstArray = Object.values(list as Record<string, unknown>).find(Array.isArray);
    list = firstArray ?? [list];
  }
  if (!Array.isArray(list)) return [];
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const item of list.slice(0, 1000))
    if (item && typeof item === "object")
      for (const k of Object.keys(item as object))
        if (!seen.has(k)) {
          seen.add(k);
          keys.push(k);
        }
  const cell = (v: unknown) =>
    v === null || v === undefined
      ? ""
      : typeof v === "object"
        ? Array.isArray(v) && v.every((x) => typeof x !== "object")
          ? v.join(", ")
          : JSON.stringify(v)
        : String(v);
  return [
    keys,
    ...list.map((item) => keys.map((k) => cell((item as Record<string, unknown>)?.[k]))),
  ];
}
