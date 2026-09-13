import { inlineToPlain, plainToInline } from "@/lib/rich-text";
import { propertyType } from "./properties/registry";
import type { PropertyTypeId } from "./properties/registry.types";
import type { PropertyDTO, SelectOptionDTO } from "./types";

const LOSSLESS: Record<string, PropertyTypeId[]> = {
  title: ["text"],
  text: ["title", "select", "multi_select", "status", "url", "email", "phone", "number", "date"],
  number: ["text", "title"],
  select: ["multi_select", "status", "text", "title"],
  multi_select: ["select", "status", "text", "title"],
  status: ["select", "multi_select", "text", "title"],
  date: ["text", "title"],
  url: ["text", "title", "email", "phone"],
  email: ["text", "title", "url", "phone"],
  phone: ["text", "title", "url", "email"],
  checkbox: ["text", "title", "number"],
  person: ["text", "title"],
  files: ["text", "title"],
  formula: ["text", "title"],
  rollup: ["text", "title"],
  relation: ["text", "title"],
  unique_id: ["text", "title", "number"],
  place: ["text", "title"],
  created_time: ["date", "text"],
  last_edited_time: ["date", "text"],
  created_by: ["person", "text"],
  last_edited_by: ["person", "text"],
  button: [],
};

export const canConvert = (from: PropertyTypeId, to: PropertyTypeId): boolean =>
  from === to || (LOSSLESS[from] ?? []).includes(to);

export const isDestructive = (from: PropertyTypeId, to: PropertyTypeId): boolean =>
  from !== to && !canConvert(from, to);

export const convertibleTypes = (from: PropertyTypeId): PropertyTypeId[] => LOSSLESS[from] ?? [];

export type ConversionResult = {
  values: Map<string, unknown>;
  newOptions: { name: string; color: string }[];
};

export function convertValues(
  from: PropertyDTO,
  to: PropertyTypeId,
  rows: { pageId: string; value: unknown }[],
  targetOptions: SelectOptionDTO[] = [],
): ConversionResult {
  const fromCore = propertyType(from.type);
  const toCore = propertyType(to);
  const values = new Map<string, unknown>();
  const newOptionNames = new Map<string, string>();
  const palette = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];

  for (const { pageId, value } of rows) {
    const text = fromCore.toText(value as any, from.config, { options: from.options });
    if (!text) {
      values.set(pageId, toCore.empty());
      continue;
    }
    if (to === "title" || to === "text") {
      values.set(pageId, plainToInline(text));
      continue;
    }
    if (to === "select" || to === "status") {
      const first = text.split(",")[0]!.trim();
      const existing = targetOptions.find((o) => o.name.toLowerCase() === first.toLowerCase());
      if (existing) values.set(pageId, existing.id);
      else if (first) {
        if (!newOptionNames.has(first.toLowerCase()))
          newOptionNames.set(first.toLowerCase(), palette[newOptionNames.size % palette.length]!);
        values.set(pageId, `new:${first}`);
      } else values.set(pageId, null);
      continue;
    }
    if (to === "multi_select") {
      const parts = text
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      values.set(
        pageId,
        parts.map((name) => {
          const existing = targetOptions.find((o) => o.name.toLowerCase() === name.toLowerCase());
          if (existing) return existing.id;
          if (!newOptionNames.has(name.toLowerCase()))
            newOptionNames.set(name.toLowerCase(), palette[newOptionNames.size % palette.length]!);
          return `new:${name}`;
        }),
      );
      continue;
    }
    const parsed = toCore.parse(text, toCore.defaultConfig(), { options: targetOptions });
    values.set(pageId, parsed === undefined ? toCore.empty() : parsed);
  }

  return {
    values,
    newOptions: [...newOptionNames].map(([name, color]) => ({ name, color })),
  };
}

export function titleTextOf(value: unknown): string {
  return inlineToPlain(value);
}
