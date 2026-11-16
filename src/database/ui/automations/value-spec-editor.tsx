"use client";

import { Plus, X } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { propertyType } from "../../properties/registry";
import type { PropertyDTO, RowDTO } from "../../types";
import { PropertyCell } from "../cells";
import type { ValueSpec } from "./api";

const SETTABLE = new Set([
  "text",
  "number",
  "select",
  "status",
  "multi_select",
  "date",
  "person",
  "checkbox",
  "url",
  "email",
  "phone",
]);

export const settableProperties = (properties: PropertyDTO[]) =>
  properties.filter((p) => SETTABLE.has(p.type));

export const triggerProperties = (properties: PropertyDTO[]) =>
  properties.filter((p) => SETTABLE.has(p.type) || p.type === "title");

const PRESET_ROW: RowDTO = {
  id: "__preset",
  title: "",
  sortIndex: 0,
  createdAt: "",
  archived: false,
  values: {},
};

const UNITS = [
  { value: "minute", label: "minutes" },
  { value: "hour", label: "hours" },
  { value: "day", label: "days" },
  { value: "week", label: "weeks" },
  { value: "month", label: "months" },
];

export function defaultSpec(property: PropertyDTO): ValueSpec {
  return { kind: "value", value: propertyType(property.type).empty() };
}

export function ValueSpecEditor({
  property,
  spec,
  onChange,
}: {
  property: PropertyDTO;
  spec: ValueSpec;
  onChange: (spec: ValueSpec) => void;
}) {
  const options = [
    { value: "value", label: "Set to" },
    ...(property.type === "person"
      ? [
          { value: "me", label: "Me" },
          { value: "author", label: "Person who triggered it" },
        ]
      : []),
    ...(property.type === "date"
      ? [
          { value: "now", label: "Now" },
          { value: "relative", label: "Relative to now" },
        ]
      : []),
    { value: "clear", label: "Clear" },
  ];

  const change = (kind: string) => {
    if (kind === "value") onChange(defaultSpec(property));
    else if (kind === "relative") onChange({ kind: "relative", amount: 1, unit: "day" });
    else onChange({ kind } as ValueSpec);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
      <Select
        className="w-[150px] shrink-0"
        value={spec.kind}
        onValueChange={change}
        options={options}
      />
      {spec.kind === "value" ? (
        <div className="min-w-[120px] flex-1 rounded-[6px] bg-[var(--bg-input)] px-2 py-0.5 shadow-[inset_0_0_0_1px_var(--border)]">
          <PropertyCell
            property={property}
            row={PRESET_ROW}
            value={spec.value}
            variant="field"
            onChange={(value) => onChange({ kind: "value", value })}
          />
        </div>
      ) : null}
      {spec.kind === "relative" ? (
        <>
          <Input
            type="number"
            aria-label="Amount"
            className="h-7 w-[70px] tabular-nums"
            value={spec.amount}
            onChange={(e) => onChange({ ...spec, amount: Math.trunc(Number(e.target.value) || 0) })}
          />
          <Select
            className="w-[100px]"
            value={spec.unit}
            onValueChange={(unit) => onChange({ ...spec, unit: unit as typeof spec.unit })}
            options={UNITS}
          />
          <span className="text-[14px] text-[var(--text-secondary)]">from now</span>
        </>
      ) : null}
    </div>
  );
}

export function ValuesEditor({
  properties,
  values,
  onChange,
  addLabel = "Add property",
}: {
  properties: PropertyDTO[];
  values: Record<string, ValueSpec>;
  onChange: (values: Record<string, ValueSpec>) => void;
  addLabel?: string;
}) {
  const settable = settableProperties(properties);
  const unused = settable.filter((p) => !(p.id in values));
  const entries = Object.entries(values);

  return (
    <div className="flex flex-col gap-1.5">
      {entries.map(([propId, spec]) => {
        const property = settable.find((p) => p.id === propId);
        return (
          <div key={propId} className="flex items-start gap-1">
            <Select
              className="w-[140px] shrink-0"
              value={propId}
              onValueChange={(next) => {
                const target = settable.find((p) => p.id === next);
                if (!target || next === propId) return;
                const out: Record<string, ValueSpec> = {};
                for (const [id, s] of entries)
                  out[id === propId ? next : id] = id === propId ? defaultSpec(target) : s;
                onChange(out);
              }}
              options={[property, ...unused]
                .filter((p): p is PropertyDTO => !!p)
                .map((p) => ({ value: p.id, label: p.name }))}
              placeholder="Property"
            />
            {property ? (
              <ValueSpecEditor
                property={property}
                spec={spec}
                onChange={(next) => onChange({ ...values, [propId]: next })}
              />
            ) : (
              <span className="flex-1 py-1 text-[13px] text-[var(--danger-text)]">
                This property was deleted
              </span>
            )}
            <button
              type="button"
              aria-label="Remove property"
              title="Remove"
              className="easel-hover flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger)]"
              onClick={() => {
                const { [propId]: _gone, ...rest } = values;
                onChange(rest);
              }}
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
      {unused.length ? (
        <button
          type="button"
          className="easel-hover flex h-7 items-center gap-1.5 self-start rounded-[6px] px-2 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          onClick={() => {
            const next = unused[0]!;
            onChange({ ...values, [next.id]: defaultSpec(next) });
          }}
        >
          <Plus size={14} /> {addLabel}
        </button>
      ) : null}
    </div>
  );
}
