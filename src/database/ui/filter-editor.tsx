"use client";

import { Button } from "@/ui/button";
import { Icon } from "@/ui/icon";
import { Input, Select } from "@/ui/inputs";
import { Plus, Trash2 } from "lucide-react";
import { propertyType } from "../properties/registry";
import {
  type FilterOperator,
  filterOperatorLabels,
  unaryOperators,
} from "../properties/registry.types";
import { verificationStatuses } from "../properties/verification";
import type { DatabaseStore } from "../store";
import type { FilterCondition, FilterGroup, PropertyDTO } from "../types";
import { useDatabase } from "./context";
import { propertyIcons } from "./layout-meta";

const RELATIVE_DATES = [
  "today",
  "tomorrow",
  "yesterday",
  "one_week_ago",
  "one_week_from_now",
  "one_month_ago",
  "one_month_from_now",
  "past_week",
  "past_month",
  "past_year",
  "next_week",
  "next_month",
  "next_year",
  "this_week",
  "this_month",
  "this_year",
];

export function FilterEditor({ store }: { store: DatabaseStore }) {
  const { database, view, updateView } = store;
  if (!database || !view) return null;
  const filter: FilterGroup = view.filter ?? { op: "and", conditions: [] };

  const setFilter = (next: FilterGroup) => updateView({ filter: next });

  const addCondition = () => {
    const property = database.properties.find((p) => p.type !== "button") ?? database.properties[0];
    if (!property) return;
    const core = propertyType(property.type);
    setFilter({
      ...filter,
      conditions: [
        ...filter.conditions,
        {
          property: property.id,
          operator: core.filterOperators[0] ?? "is",
          value: defaultOperand(property),
        },
      ],
    });
  };

  const addGroup = () =>
    setFilter({ ...filter, conditions: [...filter.conditions, { op: "and", conditions: [] }] });

  return (
    <div className="flex flex-col">
      <div className="max-h-[360px] overflow-y-auto easel-scroll p-2">
        {filter.conditions.length ? (
          filter.conditions.map((condition, index) => (
            <ConditionRow
              key={index}
              index={index}
              condition={condition}
              properties={database.properties}
              conjunction={filter.op}
              onConjunctionChange={(op) => setFilter({ ...filter, op })}
              onChange={(next) =>
                setFilter({
                  ...filter,
                  conditions: filter.conditions.map((c, i) => (i === index ? next : c)),
                })
              }
              onRemove={() =>
                setFilter({
                  ...filter,
                  conditions: filter.conditions.filter((_, i) => i !== index),
                })
              }
              depth={0}
            />
          ))
        ) : (
          <p className="px-2 py-4 text-center text-[13px] text-[var(--text-tertiary)]">
            No filters yet — results show every row.
          </p>
        )}
      </div>
      <div className="flex items-center gap-1 border-t border-[var(--border)] p-2">
        <Button size="sm" variant="subtle" onClick={addCondition}>
          <Plus size={14} /> Add filter
        </Button>
        <Button size="sm" variant="subtle" onClick={addGroup}>
          <Plus size={14} /> Add filter group
        </Button>
        {filter.conditions.length ? (
          <Button
            size="sm"
            variant="subtle"
            className="ml-auto text-[var(--danger)]"
            onClick={() => setFilter({ op: "and", conditions: [] })}
          >
            Delete all
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function ConditionRow({
  condition,
  index,
  properties,
  conjunction,
  onConjunctionChange,
  onChange,
  onRemove,
  depth,
}: {
  condition: FilterCondition | FilterGroup;
  index: number;
  properties: PropertyDTO[];
  conjunction: "and" | "or";
  onConjunctionChange: (op: "and" | "or") => void;
  onChange: (next: FilterCondition | FilterGroup) => void;
  onRemove: () => void;
  depth: number;
}) {
  const prefix =
    index === 0 ? (
      <span className="w-[68px] shrink-0 px-1 text-[13px] text-[var(--text-tertiary)]">Where</span>
    ) : index === 1 ? (
      <Select
        className="w-[68px] shrink-0"
        value={conjunction}
        onValueChange={(v) => onConjunctionChange(v as "and" | "or")}
        options={[
          { value: "and", label: "And" },
          { value: "or", label: "Or" },
        ]}
      />
    ) : (
      <span className="w-[68px] shrink-0 px-1 text-[13px] text-[var(--text-tertiary)] capitalize">
        {conjunction}
      </span>
    );

  if ("conditions" in condition) {
    const group = condition;
    return (
      <div className="mb-1 flex items-start gap-1">
        {prefix}
        <div className="flex-1 rounded-[4px] border border-[var(--border)] p-1.5">
          {group.conditions.map((child, i) => (
            <ConditionRow
              key={i}
              index={i}
              condition={child}
              properties={properties}
              conjunction={group.op}
              onConjunctionChange={(op) => onChange({ ...group, op })}
              onChange={(next) =>
                onChange({
                  ...group,
                  conditions: group.conditions.map((c, ci) => (ci === i ? next : c)),
                })
              }
              onRemove={() =>
                onChange({ ...group, conditions: group.conditions.filter((_, ci) => ci !== i) })
              }
              depth={depth + 1}
            />
          ))}
          <Button
            size="xs"
            variant="subtle"
            disabled={depth >= 2}
            onClick={() => {
              const property = properties[0];
              if (!property) return;
              onChange({
                ...group,
                conditions: [
                  ...group.conditions,
                  {
                    property: property.id,
                    operator: propertyType(property.type).filterOperators[0] ?? "is",
                    value: defaultOperand(property),
                  },
                ],
              });
            }}
          >
            <Plus size={12} /> Add filter
          </Button>
        </div>
        <button
          type="button"
          className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
          onClick={onRemove}
          aria-label="Remove filter group"
        >
          <Trash2 size={13} />
        </button>
      </div>
    );
  }

  const property = properties.find((p) => p.id === condition.property);
  const core = property ? propertyType(property.type) : null;

  return (
    <div className="mb-1 flex items-center gap-1">
      {prefix}
      <Select
        className="w-[120px] shrink-0"
        value={condition.property}
        onValueChange={(v) => {
          const next = properties.find((p) => p.id === v)!;
          onChange({
            property: v,
            operator: propertyType(next.type).filterOperators[0] ?? "is",
            value: defaultOperand(next),
          });
        }}
        options={properties.map((p) => ({
          value: p.id,
          label: p.name,
          icon: <Icon name={propertyIcons[p.type] ?? "Square"} size={14} />,
        }))}
      />
      <Select
        className="w-[110px] shrink-0"
        value={condition.operator}
        onValueChange={(v) => onChange({ ...condition, operator: v })}
        options={(core?.filterOperators ?? []).map((op) => ({
          value: op,
          label: filterOperatorLabels[op],
        }))}
      />
      {property && !unaryOperators.includes(condition.operator as FilterOperator) ? (
        <OperandInput
          property={property}
          value={condition.value}
          onChange={(value) => onChange({ ...condition, value })}
        />
      ) : (
        <span className="flex-1" />
      )}
      <button
        type="button"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
        onClick={onRemove}
        aria-label="Remove filter"
      >
        <Trash2 size={13} />
      </button>
    </div>
  );
}

export function OperandInput({
  property,
  value,
  onChange,
}: {
  property: PropertyDTO;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  if (["select", "status", "multi_select"].includes(property.type))
    return (
      <Select
        className="min-w-0 flex-1"
        value={String(value ?? "")}
        onValueChange={onChange}
        options={(property.options ?? []).map((o) => ({ value: o.id, label: o.name }))}
        placeholder="Select an option"
      />
    );

  if (["person", "created_by", "last_edited_by"].includes(property.type))
    return <PersonOperand value={value} onChange={onChange} />;

  if (property.type === "verification")
    return (
      <Select
        className="min-w-0 flex-1"
        value={String(value ?? "verified")}
        onValueChange={onChange}
        options={verificationStatuses.map((s) => ({ value: s.id, label: s.label }))}
      />
    );

  if (property.type === "checkbox")
    return (
      <Select
        className="min-w-0 flex-1"
        value={value === true ? "true" : "false"}
        onValueChange={(v) => onChange(v === "true")}
        options={[
          { value: "true", label: "Checked" },
          { value: "false", label: "Unchecked" },
        ]}
      />
    );

  if (["date", "created_time", "last_edited_time"].includes(property.type)) {
    const kind =
      typeof value === "object" && value && "kind" in value ? (value as any).kind : "exact";
    return (
      <span className="flex min-w-0 flex-1 gap-1">
        <Select
          className="min-w-0 flex-1"
          value={kind}
          onValueChange={(v) =>
            onChange(v === "exact" ? new Date().toISOString().slice(0, 10) : { kind: v })
          }
          options={[
            { value: "exact", label: "Exact date" },
            ...RELATIVE_DATES.map((k) => ({
              value: k,
              label: k.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()),
            })),
          ]}
        />
        {kind === "exact" ? (
          <Input
            type="date"
            data-bare
            className="h-7 w-[130px]"
            value={typeof value === "string" ? value.slice(0, 10) : ""}
            onChange={(e) => onChange(e.target.value)}
          />
        ) : null}
      </span>
    );
  }

  if (property.type === "number")
    return (
      <Input
        data-bare
        className="h-7 min-w-0 flex-1"
        type="number"
        value={String(value ?? "")}
        onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
      />
    );

  return (
    <Input
      data-bare
      className="h-7 min-w-0 flex-1"
      placeholder="Value"
      value={String(value ?? "")}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function PersonOperand({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const { members, currentUserId } = useDatabase();
  const others = members.filter((m) => m.id !== currentUserId);
  const known = value === "@me" || members.some((m) => m.id === value);
  return (
    <Select
      className="min-w-0 flex-1"
      value={String(value ?? "@me")}
      onValueChange={onChange}
      options={[
        { value: "@me", label: "Me" },
        ...others.map((m) => ({ value: m.id, label: m.name })),
        ...(known || !value ? [] : [{ value: String(value), label: "Former member" }]),
      ]}
    />
  );
}

export function defaultOperand(property: PropertyDTO): unknown {
  switch (property.type) {
    case "checkbox":
      return true;
    case "number":
      return 0;
    case "select":
    case "status":
    case "multi_select":
      return property.options?.[0]?.id ?? "";
    case "person":
    case "created_by":
    case "last_edited_by":
      return "@me";
    case "verification":
      return "verified";
    case "date":
    case "created_time":
    case "last_edited_time":
      return { kind: "today" };
    default:
      return "";
  }
}
