import { type Portable, listOf, numberOf, textOf } from "./coerce";
import type { MatchMode } from "./spec";

const collapse = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ");

const dayOf = (p: Portable, raw: string): string | null => {
  if (p.t === "date") return p.start.slice(0, 10);
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
};

export function normaliseKey(raw: string, mode: MatchMode): string | null {
  switch (mode) {
    case "equals":
      return raw === "" ? null : raw;
    case "trimmed": {
      const s = collapse(raw);
      return s || null;
    }
    case "ignore_case":
    case "contains": {
      const s = collapse(raw).toLocaleLowerCase();
      return s || null;
    }
    case "number": {
      const cleaned = raw.replace(/[\s,£$€¥]/g, "").replace(/%$/, "");
      if (!cleaned) return null;
      const n = Number(cleaned);
      return Number.isFinite(n) ? String(n) : null;
    }
    case "date":
      return dayOf({ t: "empty" }, raw);
  }
}

export function keysOf(p: Portable, mode: MatchMode): string[] {
  if (p.t === "empty") return [];
  if (mode === "number") {
    if (p.t === "names" || p.t === "pages" || p.t === "users")
      return unique(listOf(p).map((s) => normaliseKey(s, mode)));
    const n = numberOf(p);
    return n === null ? [] : [String(n)];
  }
  if (mode === "date") {
    const day = dayOf(p, textOf(p));
    return day ? [day] : [];
  }
  const parts =
    p.t === "names"
      ? p.names
      : p.t === "pages"
        ? p.titles
        : p.t === "users"
          ? p.names
          : [textOf(p)];
  return unique(parts.map((s) => normaliseKey(s, mode)));
}

function unique(keys: (string | null)[]): string[] {
  return [...new Set(keys.filter((k): k is string => !!k))];
}

export function keysMatch(target: string[], source: string[], mode: MatchMode): boolean {
  if (!target.length || !source.length) return false;
  if (mode === "contains") return target.some((t) => source.some((s) => t.includes(s)));
  return target.some((t) => source.includes(t));
}

export class KeyIndex {
  private readonly exact = new Map<string, number[]>();
  private readonly all: { keys: string[]; index: number }[] = [];

  constructor(
    rows: string[][],
    private readonly mode: MatchMode,
  ) {
    rows.forEach((keys, index) => {
      if (!keys.length) return;
      if (mode === "contains") this.all.push({ keys, index });
      else
        for (const key of keys) {
          const bucket = this.exact.get(key);
          if (bucket) bucket.push(index);
          else this.exact.set(key, [index]);
        }
    });
  }

  find(keys: string[]): number[] {
    if (!keys.length) return [];
    if (this.mode === "contains")
      return this.all
        .filter((entry) => keysMatch(keys, entry.keys, "contains"))
        .map((e) => e.index);
    const out = new Set<number>();
    for (const key of keys) for (const index of this.exact.get(key) ?? []) out.add(index);
    return [...out].sort((a, b) => a - b);
  }
}
