import { propertyType } from "./properties/registry";
import type { LookupCtx } from "./properties/registry.types";
import type { GroupBucket, GroupResult, GroupSpec, PropertyDTO, RowDTO } from "./types";

const startOfWeek = (d: Date, startOn: 0 | 1 = 1) => {
  const day = d.getUTCDay();
  const diff = (day - startOn + 7) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff));
};

export function bucketKeys(
  value: any,
  prop: PropertyDTO,
  spec: GroupSpec,
  lookup?: LookupCtx,
): { key: string; label: string; color?: string }[] {
  const core = propertyType(prop.type);
  const bucket: GroupBucket = spec.bucket ?? defaultBucket(prop);

  if (["select", "status"].includes(prop.type)) {
    const opt = prop.options?.find((o) => o.id === value);
    return [
      {
        key: (value as string) ?? "",
        label: opt?.name ?? (prop.type === "status" ? "No Status" : "Empty"),
        color: opt?.color,
      },
    ];
  }
  if (["multi_select"].includes(prop.type)) {
    const arr = (value as string[]) ?? [];
    if (!arr.length) return [{ key: "", label: "Empty" }];
    return arr.map((id) => {
      const opt = prop.options?.find((o) => o.id === id);
      return { key: id, label: opt?.name ?? id, color: opt?.color };
    });
  }
  if (["person", "created_by", "last_edited_by"].includes(prop.type)) {
    const arr = (value as string[]) ?? [];
    if (!arr.length) return [{ key: "", label: "No Person" }];
    return arr.map((id) => ({ key: id, label: lookup?.users?.get(id)?.name ?? id }));
  }
  if (prop.type === "relation") {
    const arr = (value as string[]) ?? [];
    if (!arr.length) return [{ key: "", label: "Empty" }];
    return arr.map((id) => ({ key: id, label: lookup?.pages?.get(id)?.title ?? "Untitled" }));
  }
  if (prop.type === "checkbox") {
    return [{ key: value ? "true" : "false", label: value ? "Checked" : "Unchecked" }];
  }
  if (["date", "created_time", "last_edited_time"].includes(prop.type)) {
    const iso =
      typeof value === "string" ? value : ((value as { start?: string } | null)?.start ?? null);
    if (!iso) return [{ key: "", label: "No Date" }];
    const d = new Date(iso);
    switch (bucket) {
      case "day":
        return [{ key: iso.slice(0, 10), label: iso.slice(0, 10) }];
      case "week": {
        const s = startOfWeek(d);
        return [
          { key: s.toISOString().slice(0, 10), label: `Week of ${s.toISOString().slice(0, 10)}` },
        ];
      }
      case "month":
        return [{ key: iso.slice(0, 7), label: iso.slice(0, 7) }];
      case "year":
        return [{ key: iso.slice(0, 4), label: iso.slice(0, 4) }];
      default: {
        const today = new Date();
        const diff = Math.round(
          (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) -
            Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())) /
            86400000,
        );
        if (diff === 0) return [{ key: "today", label: "Today" }];
        if (diff === 1) return [{ key: "tomorrow", label: "Tomorrow" }];
        if (diff === -1) return [{ key: "yesterday", label: "Yesterday" }];
        if (diff > 1 && diff <= 7) return [{ key: "next_week", label: "Next week" }];
        if (diff < -1 && diff >= -7) return [{ key: "last_week", label: "Last week" }];
        return diff > 0 ? [{ key: "future", label: "Future" }] : [{ key: "past", label: "Past" }];
      }
    }
  }
  if (prop.type === "number") {
    const n = value as number | null;
    if (n === null || n === undefined) return [{ key: "", label: "Empty" }];
    const size = spec.rangeSize ?? 10;
    const lo = Math.floor(n / size) * size;
    return [{ key: String(lo), label: `${lo} – ${lo + size}` }];
  }
  const text = core.toText(value ?? core.empty(), prop.config, lookup);
  if (bucket === "alphabetical") {
    const ch = (text.trim()[0] ?? "").toUpperCase();
    return [{ key: ch || "", label: ch || "Empty" }];
  }
  return [{ key: text, label: text || "Empty" }];
}

export function defaultBucket(prop: PropertyDTO): GroupBucket {
  if (["date", "created_time", "last_edited_time"].includes(prop.type)) return "relative";
  if (prop.type === "number") return "range";
  if (prop.type === "text" || prop.type === "title") return "exact";
  return "exact";
}

export function groupRows(
  rows: RowDTO[],
  spec: GroupSpec,
  properties: Map<string, PropertyDTO>,
  lookup?: LookupCtx,
): GroupResult[] {
  return groupRowsWithHidden(rows, spec, properties, lookup).groups;
}

export function groupRowsWithHidden(
  rows: RowDTO[],
  spec: GroupSpec,
  properties: Map<string, PropertyDTO>,
  lookup?: LookupCtx,
): { groups: GroupResult[]; hidden: GroupResult[] } {
  const prop = properties.get(spec.propertyId);
  if (!prop) return { groups: [{ key: "", label: "All", count: rows.length, rows }], hidden: [] };
  const core = propertyType(prop.type);
  const map = new Map<string, GroupResult>();

  if (["select", "status", "multi_select"].includes(prop.type)) {
    for (const opt of prop.options ?? [])
      map.set(opt.id, { key: opt.id, label: opt.name, color: opt.color, count: 0, rows: [] });
    map.set("", {
      key: "",
      label: prop.type === "status" ? "No Status" : `No ${prop.name}`,
      count: 0,
      rows: [],
    });
  }
  if (prop.type === "checkbox") {
    map.set("false", { key: "false", label: "Unchecked", count: 0, rows: [] });
    map.set("true", { key: "true", label: "Checked", count: 0, rows: [] });
  }

  for (const row of rows) {
    const value = row.values[prop.id] ?? core.empty();
    const keys = bucketKeys(value, prop, spec, { ...lookup, options: prop.options });
    for (const k of keys) {
      const existing = map.get(k.key);
      if (existing) {
        existing.rows!.push(row);
        existing.count++;
      } else {
        map.set(k.key, { key: k.key, label: k.label, color: k.color, count: 1, rows: [row] });
      }
    }
  }

  let groups = [...map.values()];
  if (spec.order?.length) {
    const order = spec.order;
    groups.sort((a, b) => {
      const ia = order.indexOf(a.key);
      const ib = order.indexOf(b.key);
      return (ia < 0 ? order.length : ia) - (ib < 0 ? order.length : ib);
    });
  } else if (["date", "created_time", "last_edited_time", "number"].includes(prop.type)) {
    groups.sort((a, b) => (a.key === "" ? 1 : b.key === "" ? -1 : a.key.localeCompare(b.key)));
  }
  if (!spec.order?.length && spec.direction === "desc") {
    const empty = groups.filter((g) => g.key === "");
    groups = [...groups.filter((g) => g.key !== "").reverse(), ...empty];
  }
  const hidden = spec.hidden?.length ? groups.filter((g) => spec.hidden!.includes(g.key)) : [];
  if (spec.hidden?.length) groups = groups.filter((g) => !spec.hidden!.includes(g.key));
  if (spec.hideEmpty) groups = groups.filter((g) => g.count > 0);
  return { groups, hidden };
}

export const boardGroupableTypes = ["select", "status", "multi_select", "person", "checkbox"];

export function groupableTypes(): string[] {
  return [
    "select",
    "status",
    "multi_select",
    "person",
    "relation",
    "checkbox",
    "date",
    "created_time",
    "last_edited_time",
    "created_by",
    "last_edited_by",
    "number",
    "text",
    "title",
    "formula",
  ];
}
