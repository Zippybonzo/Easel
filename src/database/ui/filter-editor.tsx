"use client";

import { cn } from "@/lib/cn";
import { Button, iconButtonSmClass } from "@/ui/button";
import { Icon } from "@/ui/icon";
import { Plus, Trash2 } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { propertyType } from "../properties/registry";
import {
  type FilterOperator,
  filterOperatorLabels,
  unaryOperators,
} from "../properties/registry.types";
import { verificationStatuses } from "../properties/verification";
import type { DatabaseStore } from "../store";
import type { FilterCondition, FilterGroup, PropertyDTO } from "../types";
import { AiFilterPrompt } from "./ai/view-filter";
import { useDatabase } from "./context";
import { propertyIcons } from "./layout-meta";
import { suggestFilterProperty } from "./suggest";

const removeButtonClass = cn(
  iconButtonSmClass,
  "text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger)]",
);

/** A control whose name is not on screen: the label is for screen readers only. */
function Labelled({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={cn("flex min-w-0", className)}>
      <span className="sr-only">{label}</span>
      {children}
    </label>
  );
}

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

/**
 * A view's filter panel. With `aiPrompt` (the toolbar's own panel), a row at the top lets a
 * person describe what to show instead of building the rules; it renders only where AI is on.
 */
export function FilterEditor({
  store,
  aiPrompt,
}: {
  store: DatabaseStore;
  aiPrompt?: boolean;
}) {
  return (
    <>
      {aiPrompt ? <AiFilterPrompt store={store} /> : null}
      <FilterRules store={store} />
    </>
  );
}

function FilterRules({ store }: { store: DatabaseStore }) {
  const { database, view, updateView } = store;
  const { toast } = useToast();
  const [picking, setPicking] = useState(false);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), 200);
    return () => clearTimeout(timer);
  }, []);
  if (!database || !view) return null;
  const filter: FilterGroup = view.filter ?? { op: "and", conditions: [] };
  const filterable = database.properties.filter((p) => p.type !== "button");

  const setFilter = (next: FilterGroup) => updateView({ filter: next });

  // Like Notion, a new rule starts without a value, so it narrows nothing until one is chosen.
  const addCondition = (property: PropertyDTO) => {
    const core = propertyType(property.type);
    setFocusIndex(filter.conditions.length);
    setPicking(false);
    setFilter({
      ...filter,
      conditions: [
        ...filter.conditions,
        {
          property: property.id,
          operator: core.filterOperators[0] ?? "is",
          value: blankOperand(property),
        },
      ],
    });
  };

  const addGroup = () =>
    setFilter({ ...filter, conditions: [...filter.conditions, { op: "and", conditions: [] }] });

  if (!filter.conditions.length || picking)
    return (
      <PropertyPicker
        properties={filterable}
        suggested={suggestFilterProperty(filterable, view)}
        onPick={addCondition}
        onAdvanced={filter.conditions.length ? undefined : addGroup}
        onBack={filter.conditions.length ? () => setPicking(false) : undefined}
      />
    );

  return (
    <div className="flex flex-col">
      <div
        className="max-h-[360px] overflow-y-auto overscroll-contain easel-scroll p-2"
        data-settled={settled}
      >
        {filter.conditions.map((condition, index) => (
          <ConditionRow
            key={index}
            index={index}
            condition={condition}
            properties={database.properties}
            conjunction={filter.op}
            autoFocus={focusIndex === index}
            onConjunctionChange={(op) => setFilter({ ...filter, op })}
            onChange={(next) =>
              setFilter({
                ...filter,
                conditions: filter.conditions.map((c, i) => (i === index ? next : c)),
              })
            }
            onRemove={() => {
              setFocusIndex(null);
              setFilter({
                ...filter,
                conditions: filter.conditions.filter((_, i) => i !== index),
              });
            }}
            depth={0}
          />
        ))}
      </div>
      <div className="flex items-center gap-1 border-t border-[var(--border)] p-2">
        <Button size="sm" variant="subtle" onClick={() => setPicking(true)}>
          <Plus size={14} /> Add filter
        </Button>
        <Button size="sm" variant="subtle" onClick={addGroup}>
          <Plus size={14} /> Add filter group
        </Button>
        <Button
          size="sm"
          variant="danger"
          className="ml-auto"
          onClick={() => {
            const before = filter;
            setFilter({ op: "and", conditions: [] });
            toast("Filters deleted", {
              action: {
                label: "Undo",
                onClick: () => void updateView({ filter: before }, view.id),
              },
            });
          }}
        >
          Delete all
        </Button>
      </div>
    </div>
  );
}

function PropertyPicker({
  properties,
  suggested,
  onPick,
  onAdvanced,
  onBack,
}: {
  properties: PropertyDTO[];
  /** The likely choice: listed first and highlighted, so Enter takes it. */
  suggested?: PropertyDTO;
  onPick: (property: PropertyDTO) => void;
  onAdvanced?: () => void;
  onBack?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const needle = query.trim().toLowerCase();
  const ordered = suggested
    ? [suggested, ...properties.filter((p) => p.id !== suggested.id)]
    : properties;
  const matches = needle
    ? properties.filter((p) => p.name.toLowerCase().includes(needle))
    : ordered;
  const current = Math.min(active, Math.max(0, matches.length - 1));
  const optionId = (i: number) => `${listId}-${i}`;

  return (
    <div className="flex flex-col">
      <div className="p-2 pb-1">
        <Input
          autoFocus
          value={query}
          placeholder="Filter by…"
          aria-label="Filter by property"
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={matches.length ? optionId(current) : undefined}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const step = e.key === "ArrowDown" ? 1 : -1;
              setActive((current + step + matches.length) % Math.max(1, matches.length));
            } else if (e.key === "Enter" && matches[current]) {
              e.preventDefault();
              onPick(matches[current]!);
            } else if (e.key === "Escape" && onBack) {
              e.preventDefault();
              e.stopPropagation();
              onBack();
            }
          }}
        />
      </div>
      <div
        id={listId}
        role="listbox"
        aria-label="Properties"
        className="max-h-[300px] overflow-y-auto overscroll-contain easel-scroll p-1 pt-0"
      >
        {matches.length ? (
          matches.map((p, i) => (
            <button
              key={p.id}
              id={optionId(i)}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={i === current}
              onMouseMove={() => setActive(i)}
              onClick={() => onPick(p)}
              className={cn(
                "easel-hover flex h-[30px] w-full items-center gap-2 rounded-[8px] px-2 text-left text-[14px] outline-none",
                i === current && "bg-[var(--bg-hover)]",
              )}
            >
              <span className="flex w-4 shrink-0 items-center justify-center text-[var(--text-secondary)]">
                <Icon name={propertyIcons[p.type] ?? "Square"} size={15} />
              </span>
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              {!needle && p.id === suggested?.id ? (
                <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">Suggested</span>
              ) : null}
            </button>
          ))
        ) : (
          <p className="px-2 py-3 text-[13px] text-[var(--text-secondary)]">
            No properties match “{query.trim()}”.
          </p>
        )}
      </div>
      {onAdvanced ? (
        <div className="border-t border-[var(--border)] p-1">
          <button
            type="button"
            onClick={onAdvanced}
            className="easel-hover flex h-[30px] w-full items-center gap-2 rounded-[8px] px-2 text-left text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <span className="flex w-4 shrink-0 items-center justify-center">
              <Plus size={15} />
            </span>
            Add advanced filter
          </button>
        </div>
      ) : null}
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
  autoFocus,
}: {
  condition: FilterCondition | FilterGroup;
  index: number;
  properties: PropertyDTO[];
  conjunction: "and" | "or";
  onConjunctionChange: (op: "and" | "or") => void;
  onChange: (next: FilterCondition | FilterGroup) => void;
  onRemove: () => void;
  depth: number;
  autoFocus?: boolean;
}) {
  const prefix =
    index === 0 ? (
      <span className="w-[68px] shrink-0 px-2 text-[14px] text-[var(--text-secondary)]">Where</span>
    ) : index === 1 ? (
      <Labelled label="Match rules with" className="w-[68px] shrink-0">
        <Select
          className="w-full"
          value={conjunction}
          onValueChange={(v) => onConjunctionChange(v as "and" | "or")}
          options={[
            { value: "and", label: "And" },
            { value: "or", label: "Or" },
          ]}
        />
      </Labelled>
    ) : (
      <span className="w-[68px] shrink-0 px-2 text-[14px] capitalize text-[var(--text-secondary)]">
        {conjunction}
      </span>
    );

  if ("conditions" in condition) {
    const group = condition;
    return (
      <div className="mb-1 flex items-start gap-1">
        {prefix}
        <div className="min-w-0 flex-1 rounded-[8px] border border-[var(--border)] p-1.5">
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
            <Plus size={14} /> Add filter
          </Button>
        </div>
        <Tooltip label="Remove filter group">
          <button
            type="button"
            className={cn(removeButtonClass, "mt-1")}
            onClick={onRemove}
            aria-label="Remove filter group"
          >
            <Trash2 size={14} />
          </button>
        </Tooltip>
      </div>
    );
  }

  const property = properties.find((p) => p.id === condition.property);
  const core = property ? propertyType(property.type) : null;
  const hasOperand = !!property && !unaryOperators.includes(condition.operator as FilterOperator);

  // On a phone-width popover the value moves to a second line under the property and
  // condition, instead of being squeezed to a sliver beside them.
  return (
    <div className="easel-row-in mb-1 flex flex-wrap items-center gap-1 [&_button]:whitespace-nowrap">
      {prefix}
      <Labelled label="Property" className="w-[116px] shrink-0 max-sm:w-auto max-sm:flex-1">
        <Select
          className="w-full overflow-hidden"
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
      </Labelled>
      <Labelled label="Condition" className="w-[100px] shrink-0 max-sm:w-auto max-sm:flex-1">
        <Select
          className="w-full overflow-hidden"
          value={condition.operator}
          onValueChange={(v) => onChange({ ...condition, operator: v })}
          options={(core?.filterOperators ?? []).map((op) => ({
            value: op,
            label: filterOperatorLabels[op],
          }))}
        />
      </Labelled>
      <div
        className={cn(
          "flex min-w-0 flex-1 items-center justify-end gap-1",
          hasOperand && "max-sm:basis-full max-sm:pl-[72px]",
        )}
      >
        {hasOperand && property ? (
          <OperandInput
            property={property}
            value={condition.value}
            autoFocus={autoFocus}
            onChange={(value) => onChange({ ...condition, value })}
          />
        ) : null}
        <Tooltip label="Remove filter">
          <button
            type="button"
            className={removeButtonClass}
            onClick={onRemove}
            aria-label={property ? `Remove filter on ${property.name}` : "Remove filter"}
          >
            <Trash2 size={14} />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

/**
 * The value side of a rule. With `autoFocus` (a rule just added) its first control takes focus,
 * whether that is a text field or a choice, so the next keystroke picks the value.
 */
export function OperandInput(props: {
  property: PropertyDTO;
  value: unknown;
  onChange: (value: unknown) => void;
  autoFocus?: boolean;
}) {
  const wrap = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    const root = wrap.current;
    if (!props.autoFocus || !root || root.contains(document.activeElement)) return;
    root.querySelector<HTMLElement>("button, input")?.focus({ preventScroll: true });
  }, [props.autoFocus]);
  return (
    <span ref={wrap} className="flex min-w-0 flex-1">
      <OperandControl {...props} />
    </span>
  );
}

function OperandControl({
  property,
  value,
  onChange,
  autoFocus,
}: {
  property: PropertyDTO;
  value: unknown;
  onChange: (value: unknown) => void;
  autoFocus?: boolean;
}) {
  if (["select", "status", "multi_select"].includes(property.type))
    return (
      <Labelled label="Value" className="flex-1">
        <Select
          className="w-full overflow-hidden"
          value={String(value ?? "")}
          onValueChange={onChange}
          options={(property.options ?? []).map((o) => ({ value: o.id, label: o.name }))}
          placeholder="Choose…"
        />
      </Labelled>
    );

  if (["person", "created_by", "last_edited_by"].includes(property.type))
    return <PersonOperand value={value} onChange={onChange} />;

  if (property.type === "verification")
    return (
      <Labelled label="Value" className="flex-1">
        <Select
          className="w-full"
          value={String(value ?? "verified")}
          onValueChange={onChange}
          options={verificationStatuses.map((s) => ({ value: s.id, label: s.label }))}
        />
      </Labelled>
    );

  if (property.type === "checkbox")
    return (
      <Labelled label="Value" className="flex-1">
        <Select
          className="w-full"
          value={value === true ? "true" : "false"}
          onValueChange={(v) => onChange(v === "true")}
          options={[
            { value: "true", label: "Checked" },
            { value: "false", label: "Unchecked" },
          ]}
        />
      </Labelled>
    );

  if (["date", "created_time", "last_edited_time"].includes(property.type)) {
    const kind =
      typeof value === "object" && value && "kind" in value ? (value as any).kind : "exact";
    return (
      <span className="flex min-w-0 flex-1 gap-1">
        <Labelled label="Date" className="flex-1">
          <Select
            className="w-full"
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
        </Labelled>
        {kind === "exact" ? (
          <Input
            type="date"
            data-bare
            aria-label="Date"
            className="h-7 w-[130px] shrink-0"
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
        autoFocus={autoFocus}
        aria-label="Value"
        placeholder="Value"
        value={String(value ?? "")}
        onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
      />
    );

  return (
    <Input
      data-bare
      className="h-7 min-w-0 flex-1"
      placeholder="Value"
      aria-label="Value"
      autoFocus={autoFocus}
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
    <Labelled label="Person" className="flex-1">
      <Select
        className="w-full"
        value={String(value ?? "@me")}
        placeholder="Select a person"
        onValueChange={onChange}
        options={[
          { value: "@me", label: "Me" },
          ...others.map((m) => ({ value: m.id, label: m.name })),
          ...(known || !value ? [] : [{ value: String(value), label: "Former member" }]),
        ]}
      />
    </Labelled>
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

/** A view filter's new rule: blank where a blank means "not chosen yet", so it narrows nothing. */
export function blankOperand(property: PropertyDTO): unknown {
  switch (property.type) {
    case "checkbox":
      return true;
    case "number":
      return null;
    case "verification":
      return "verified";
    default:
      return "";
  }
}
