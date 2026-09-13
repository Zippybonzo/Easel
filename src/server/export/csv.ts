import { propertyType } from "@/database/properties/registry";
import type { LookupCtx } from "@/database/properties/registry.types";
import type { PropertyDTO, RowDTO } from "@/database/types";

const quote = (v: string): string => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function rowsToCsv(rows: RowDTO[], properties: PropertyDTO[], lookup?: LookupCtx): string {
  const header = properties.map((p) => quote(p.name)).join(",");
  const lines = rows.map((row) =>
    properties
      .map((p) => {
        const core = propertyType(p.type);
        const text = core.toText(row.values[p.id] as any, p.config, {
          ...lookup,
          options: p.options,
        });
        return quote(text ?? "");
      })
      .join(","),
  );
  return [header, ...lines].join("\r\n");
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
      continue;
    }
    if (c === '"') {
      inQuotes = true;
      continue;
    }
    if (c === ",") {
      row.push(field);
      field = "";
      continue;
    }
    if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      continue;
    }
    field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export function inferPropertyType(values: string[]): string {
  const nonEmpty = values.filter((v) => v.trim() !== "").slice(0, 200);
  if (!nonEmpty.length) return "text";
  const isNumber = nonEmpty.every((v) => !Number.isNaN(Number(v.replace(/[,£$€%\s]/g, ""))));
  if (isNumber) return "number";
  const isCheckbox = nonEmpty.every((v) =>
    ["true", "false", "yes", "no", "checked", "unchecked", "1", "0"].includes(
      v.trim().toLowerCase(),
    ),
  );
  if (isCheckbox) return "checkbox";
  const isDate = nonEmpty.every((v) => !Number.isNaN(new Date(v).getTime()) && /\d/.test(v));
  if (isDate) return "date";
  const isEmail = nonEmpty.every((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()));
  if (isEmail) return "email";
  const isUrl = nonEmpty.every((v) => /^https?:\/\//.test(v.trim()));
  if (isUrl) return "url";
  const unique = new Set(nonEmpty.map((v) => v.trim().toLowerCase()));
  if (unique.size <= Math.max(2, Math.min(20, nonEmpty.length / 3))) {
    const hasCommas = nonEmpty.some((v) => v.includes(","));
    return hasCommas ? "multi_select" : "select";
  }
  return "text";
}
