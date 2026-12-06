import type { NumberFormat } from "@/database/properties/number";
import type { PropertyTypeId } from "@/database/properties/registry.types";
import { suggestPropertyType } from "@/database/ui/suggest";
import type { FieldConfig, FieldType } from "../types";

const SAME: Partial<Record<PropertyTypeId, FieldType>> = {
  text: "text",
  number: "number",
  select: "single_select",
  status: "single_select",
  multi_select: "multi_select",
  date: "date",
  checkbox: "checkbox",
  url: "url",
  email: "email",
  phone: "phone",
  person: "user",
  files: "attachment",
  created_time: "created_time",
  last_edited_time: "modified_time",
  created_by: "created_by",
  last_edited_by: "modified_by",
  unique_id: "autonumber",
};

const SYMBOLS: Partial<Record<NumberFormat, string>> = {
  currency_gbp: "£",
  currency_usd: "$",
  currency_eur: "€",
  currency_jpy: "¥",
};

/**
 * The field type a new field's name asks for, from the same rules as database properties:
 * "Owner" is a user, "Budget" currency in the locale's money, "Progress" a percent, "Due" a
 * date. Null when the name says nothing about its type.
 */
export function suggestFieldType(
  name: string,
  locale?: string,
): { type: FieldType; config: FieldConfig } | null {
  const suggestion = suggestPropertyType(name, locale);
  if (!suggestion) return null;
  const format = suggestion.config?.format;
  if (format === "percent") return { type: "percent", config: {} };
  if (format && SYMBOLS[format]) return { type: "currency", config: { symbol: SYMBOLS[format] } };
  const type = SAME[suggestion.type];
  return type ? { type, config: {} } : null;
}
