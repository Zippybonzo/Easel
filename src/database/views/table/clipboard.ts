export function parseTSV(input: string): string[][] {
  let text = input.replace(/^﻿/, "");
  if (!text) return [];
  if (text.endsWith("\r\n")) text = text.slice(0, -2);
  else if (text.endsWith("\n") || text.endsWith("\r")) text = text.slice(0, -1);

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let i = 0;
  let atFieldStart = true;

  while (i <= text.length) {
    if (atFieldStart && text[i] === '"') {
      let j = i + 1;
      let value = "";
      let closed = false;
      while (j < text.length) {
        const ch = text[j]!;
        if (ch === '"') {
          if (text[j + 1] === '"') {
            value += '"';
            j += 2;
            continue;
          }
          closed = true;
          j++;
          break;
        }
        value += ch;
        j++;
      }
      const next = text[j];
      if (closed && (j >= text.length || next === "\t" || next === "\n" || next === "\r")) {
        field = value;
        i = j;
        atFieldStart = false;
        continue;
      }
    }

    const ch = text[i];
    if (i === text.length) {
      row.push(field);
      rows.push(row);
      break;
    }
    if (ch === "\t") {
      row.push(field);
      field = "";
      atFieldStart = true;
      i++;
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      atFieldStart = true;
      i += ch === "\r" && text[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += ch;
    atFieldStart = false;
    i++;
  }
  return rows;
}

const needsQuotes = (value: string) => /[\t\n\r"]/.test(value);

export function serialiseTSV(rows: string[][]): string {
  return rows
    .map((row) =>
      row.map((cell) => (needsQuotes(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join("\t"),
    )
    .join("\n");
}

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\r?\n/g, "<br>");

export function serialiseHTML(rows: string[][], header?: string[]): string {
  const head = header?.length
    ? `<thead><tr>${header.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead>`
    : "";
  const body = rows
    .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`)
    .join("");
  return `<meta charset="utf-8"><table>${head}<tbody>${body}</tbody></table>`;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === "#") {
      const n =
        code[1] === "x" || code[1] === "X"
          ? Number.parseInt(code.slice(2), 16)
          : Number.parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : match;
    }
    return ENTITIES[code.toLowerCase()] ?? match;
  });
}

const cellText = (html: string) =>
  decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li)>\s*/gi, "\n")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]+>/g, "")
      .replace(/[ \t\r\n]+/g, (ws) => (ws.includes("\n") ? "\n" : " ")),
  )
    .replace(/ /g, " ")
    .trim();

export function parseHTMLTable(html: string): string[][] | null {
  const table = /<table[\s\S]*?<\/table>/i.exec(html);
  if (!table) return null;
  const rows: string[][] = [];
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  for (let match = rowRe.exec(table[0]); match; match = rowRe.exec(table[0])) {
    const cells: string[] = [];
    const cellRe = /<t([dh])([^>]*)>([\s\S]*?)<\/t\1>/gi;
    for (let cell = cellRe.exec(match[1]!); cell; cell = cellRe.exec(match[1]!)) {
      const span = /colspan\s*=\s*["']?(\d+)/i.exec(cell[2] ?? "");
      cells.push(cellText(cell[3] ?? ""));
      for (let k = 1; k < Math.min(Number(span?.[1] ?? 1), 50); k++) cells.push("");
    }
    rows.push(cells);
  }
  return rows.length ? rows : null;
}

export function clipboardMatrix(data: { text?: string | null; html?: string | null }): string[][] {
  const text = data.text ?? "";
  if (text && (text.includes("\t") || text.includes("\n") || !data.html)) return parseTSV(text);
  const fromHtml = data.html ? parseHTMLTable(data.html) : null;
  if (fromHtml) return fromHtml;
  return text ? parseTSV(text) : [];
}
