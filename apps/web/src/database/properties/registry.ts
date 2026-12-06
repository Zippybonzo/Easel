import type { PropertyDTO } from "../types";
import { buttonProperty } from "./button";
import { checkboxProperty } from "./checkbox";
import {
  createdByProperty,
  createdTimeProperty,
  lastEditedByProperty,
  lastEditedTimeProperty,
} from "./computed-meta";
import { dateProperty } from "./date";
import { emailProperty } from "./email";
import { filesProperty } from "./files";
import { formulaProperty } from "./formula";
import { multiSelectProperty } from "./multi_select";
import { numberProperty } from "./number";
import { personProperty } from "./person";
import { phoneProperty } from "./phone";
import { placeProperty } from "./place";
import type { PropertyCore, PropertyTypeId } from "./registry.types";
import { relationProperty } from "./relation";
import { rollupProperty } from "./rollup";
import { selectProperty } from "./select";
import { statusProperty } from "./status";
import { textProperty } from "./text";
import { titleProperty } from "./title";
import { uniqueIdProperty } from "./unique_id";
import { urlProperty } from "./url";
import { verificationProperty } from "./verification";

export const propertyRegistry: Record<PropertyTypeId, PropertyCore<any, any>> = {
  title: titleProperty,
  text: textProperty,
  number: numberProperty,
  select: selectProperty,
  multi_select: multiSelectProperty,
  status: statusProperty,
  date: dateProperty,
  person: personProperty,
  files: filesProperty,
  checkbox: checkboxProperty,
  url: urlProperty,
  email: emailProperty,
  phone: phoneProperty,
  formula: formulaProperty,
  relation: relationProperty,
  rollup: rollupProperty,
  created_time: createdTimeProperty,
  last_edited_time: lastEditedTimeProperty,
  created_by: createdByProperty,
  last_edited_by: lastEditedByProperty,
  unique_id: uniqueIdProperty,
  button: buttonProperty,
  place: placeProperty,
  verification: verificationProperty,
};

const asText = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

const unknownProperty: PropertyCore<any, any> = {
  id: "unknown" as PropertyTypeId,
  label: "Unsupported",
  icon: "Square",
  group: "advanced",
  isComputed: true,
  defaultConfig: () => ({}),
  empty: () => null,
  isEmpty: (v) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length),
  toText: (v) => asText(v),
  parse: () => undefined,
  validate: () => ({ ok: false, error: "Unsupported property type" }),
  serialise: (v) => ({ json: v ?? null, text: null, number: null, date: null, dateEnd: null }),
  filterOperators: [],
  compile: () => null,
  matches: () => true,
  sortKey: () => null,
  aggregations: ["none", "count_all"],
};

export const strictPropertyType = (id: PropertyTypeId): PropertyCore<any, any> => {
  if (!Object.hasOwn(propertyRegistry, id)) throw new Error(`Unknown property type: ${id}`);
  return propertyRegistry[id];
};

export const propertyType = (id: PropertyTypeId): PropertyCore<any, any> =>
  Object.hasOwn(propertyRegistry, id) ? propertyRegistry[id] : unknownProperty;

export const isPropertyValueEmpty = (
  property: Pick<PropertyDTO, "type" | "config">,
  value: unknown,
) => {
  if (value === null || value === undefined || value === "") return true;
  if (Array.isArray(value) && !value.length) return true;
  return propertyType(property.type).isEmpty(value, property.config);
};

export const allPropertyTypes = Object.values(propertyRegistry);

export const propertyTypeGroups = {
  basic: allPropertyTypes.filter((p) => p.group === "basic"),
  advanced: allPropertyTypes.filter((p) => p.group === "advanced"),
  computed: allPropertyTypes.filter((p) => p.group === "computed"),
};

export const isComputedType = (id: PropertyTypeId) => !!propertyType(id).isComputed;
export const hasOptions = (id: PropertyTypeId) => !!propertyType(id).hasOptions;
export const formSupportedTypes = allPropertyTypes.filter((p) => p.formSupported).map((p) => p.id);

export * from "./registry.types";
