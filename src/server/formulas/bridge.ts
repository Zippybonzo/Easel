import { propertyType } from "@/database/properties/registry";
import type { PropertyDTO } from "@/database/types";
import { type FType, type FValue, T } from "./types";

export function formulaTypeFor(prop: PropertyDTO): FType {
  switch (prop.type) {
    case "number":
    case "unique_id":
      return T.number;
    case "checkbox":
      return T.boolean;
    case "date":
    case "created_time":
    case "last_edited_time":
      return T.date;
    case "person":
    case "created_by":
    case "last_edited_by":
      return T.list(T.user);
    case "relation":
      return T.list(T.page);
    case "multi_select":
    case "files":
      return T.list(T.string);
    case "formula":
      switch (prop.config?.resultType) {
        case "number":
          return T.number;
        case "boolean":
          return T.boolean;
        case "date":
          return T.date;
        case "list":
          return T.list();
        default:
          return T.string;
      }
    case "rollup":
      return T.any;
    default:
      return T.string;
  }
}

export function propTypeMap(props: PropertyDTO[]): Map<string, FType> {
  return new Map(props.map((p) => [p.name, formulaTypeFor(p)]));
}

export function toFormulaValue(prop: PropertyDTO, value: unknown, lookup: any): FValue {
  switch (prop.type) {
    case "number":
      return (value as number) ?? null;
    case "unique_id":
      return (value as any)?.number ?? null;
    case "checkbox":
      return !!value;
    case "date": {
      const v = value as { start?: string } | null;
      return v?.start ? new Date(v.start) : null;
    }
    case "created_time":
    case "last_edited_time":
      return value ? new Date(String(value)) : null;
    case "person":
    case "created_by":
    case "last_edited_by":
      return ((value as string[]) ?? []).map((id) => ({
        __kind: "user" as const,
        id,
        name: lookup?.users?.get(id)?.name ?? id,
        email: null,
      }));
    case "relation":
      return ((value as string[]) ?? []).map((id) => ({
        __kind: "page" as const,
        id,
        title: lookup?.pages?.get(id)?.title ?? "Untitled",
      }));
    case "multi_select":
      return ((value as string[]) ?? []).map(
        (id) => prop.options?.find((o) => o.id === id)?.name ?? id,
      );
    case "files":
      return ((value as string[]) ?? []).map((id) => lookup?.files?.get(id)?.name ?? id);
    case "formula":
    case "rollup":
      return (value as FValue) ?? null;
    default:
      return propertyType(prop.type).toText(value as any, prop.config, {
        ...lookup,
        options: prop.options,
      });
  }
}
