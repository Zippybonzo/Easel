"use client";

import { cn } from "@/lib/cn";
import { Button } from "@/ui/button";
import { Icon } from "@/ui/icon";
import { ChevronDown, Database, ListFilter, Plus, Sigma, X } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Tooltip } from "@/ui/tooltip";
import type { ReactNode } from "react";
import { useState } from "react";
import { countConditions } from "../../filters";
import { propertyType } from "../../properties/registry";
import type { FilterGroup, PropertyDTO } from "../../types";
import { ConditionRow, defaultOperand } from "../filter-editor";
import { propertyIcons } from "../layout-meta";
import { SourcePicker } from "../source-picker";
import type { KeyRef, MatchMode } from "./api";

export function Clause({
  label,
  children,
  className,
}: {
  label: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("dops-clause", className)}>
      <div className="dops-clause-label">{label}</div>
      <div className="dops-controls">{children}</div>
    </div>
  );
}

export function Word({ children }: { children: ReactNode }) {
  return <span className="dops-word">{children}</span>;
}

export function DbChip({ title, icon }: { title: string; icon?: unknown }) {
  return (
    <span className="dops-chip">
      {icon ? (
        <PageIcon icon={icon as never} size={14} kind="database" />
      ) : (
        <Database size={14} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
      )}
      <span className="truncate">{title || "Untitled"}</span>
    </span>
  );
}

const propertyOption = (p: PropertyDTO) => ({
  value: p.id,
  label: p.name || "Untitled",
  icon: (
    <Icon
      name={propertyIcons[p.type] ?? "Square"}
      size={15}
      className="shrink-0 text-[var(--text-tertiary)]"
    />
  ),
});

export function PropertySelect({
  properties,
  value,
  onChange,
  placeholder = "Property",
  extra = [],
  className,
}: {
  properties: PropertyDTO[];
  value: string;
  onChange: (id: string) => void;
  placeholder?: string;
  extra?: { value: string; label: ReactNode; icon?: ReactNode }[];
  className?: string;
}) {
  return (
    <Select
      className={cn("dops-select", !value && "dops-select-empty", className)}
      value={value}
      onValueChange={onChange}
      placeholder={placeholder}
      options={[...properties.map(propertyOption), ...extra]}
    />
  );
}

const FORMULA = "__formula";

export function KeySelect({
  properties,
  value,
  onChange,
  placeholder,
  hint,
}: {
  properties: PropertyDTO[];
  value: KeyRef;
  onChange: (ref: KeyRef) => void;
  placeholder: string;
  hint?: string;
}) {
  return (
    <span className="dops-key">
      <PropertySelect
        properties={properties}
        value={value.kind === "formula" ? FORMULA : value.propertyId}
        placeholder={placeholder}
        onChange={(id) =>
          onChange(
            id === FORMULA
              ? { kind: "formula", expression: value.kind === "formula" ? value.expression : "" }
              : { kind: "property", propertyId: id },
          )
        }
        extra={[
          {
            value: FORMULA,
            label: "Formula…",
            icon: <Sigma size={15} className="shrink-0 text-[var(--text-tertiary)]" />,
          },
        ]}
      />
      {value.kind === "formula" ? (
        <FormulaInput
          value={value.expression}
          onChange={(expression) => onChange({ kind: "formula", expression })}
          placeholder={hint ?? 'lower(prop("Name"))'}
        />
      ) : null}
    </span>
  );
}

export function FormulaInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <Input
      aria-label="Formula"
      className="dops-formula h-7"
      value={value}
      spellCheck={false}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export const MATCH_LABELS: Record<MatchMode, string> = {
  equals: "is exactly",
  ignore_case: "is",
  trimmed: "is, ignoring spaces",
  contains: "contains",
  number: "is the same number as",
  date: "is the same day as",
};

export function ModeSelect({
  value,
  onChange,
}: { value: MatchMode; onChange: (m: MatchMode) => void }) {
  return (
    <Select
      className="dops-select dops-mode"
      value={value}
      onValueChange={(v) => onChange(v as MatchMode)}
      options={[
        { value: "ignore_case", label: "is (any case)" },
        { value: "equals", label: "is exactly" },
        { value: "trimmed", label: "is, ignoring spaces" },
        { value: "contains", label: "contains" },
        { value: "number", label: "is the same number as" },
        { value: "date", label: "is the same day as" },
      ]}
    />
  );
}

export function FilterButton({
  properties,
  filter,
  onChange,
  everything = "All rows",
}: {
  properties: PropertyDTO[];
  filter: FilterGroup | null;
  onChange: (filter: FilterGroup | null) => void;
  everything?: string;
}) {
  const [open, setOpen] = useState(false);
  const group: FilterGroup = filter ?? { op: "and", conditions: [] };
  const usable = properties.filter((p) => p.type !== "button");
  const count = countConditions(filter);
  const set = (next: FilterGroup) => onChange(next.conditions.length ? next : null);
  const add = () => {
    const property = usable[0];
    if (!property) return;
    set({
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
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn("dops-pill", count > 0 && "dops-pill-active")}>
          <ListFilter size={14} className="shrink-0" aria-hidden />
          <span className="truncate tabular-nums">
            {count ? `${count} ${count === 1 ? "condition" : "conditions"}` : everything}
          </span>
          <ChevronDown size={14} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[520px] max-w-[calc(100vw-24px)] p-0">
        <div className="max-h-[320px] overflow-y-auto easel-scroll p-2">
          {group.conditions.length ? (
            group.conditions.map((condition, index) => (
              <ConditionRow
                key={index}
                index={index}
                condition={condition}
                properties={usable}
                conjunction={group.op}
                onConjunctionChange={(op) => set({ ...group, op })}
                onChange={(next) =>
                  set({
                    ...group,
                    conditions: group.conditions.map((c, i) => (i === index ? next : c)),
                  })
                }
                onRemove={() =>
                  set({ ...group, conditions: group.conditions.filter((_, i) => i !== index) })
                }
                depth={0}
              />
            ))
          ) : (
            <p className="px-2 py-4 text-center text-[13px] text-[var(--text-secondary)] [text-wrap:pretty]">
              Every row is included. Add a condition to narrow it down.
            </p>
          )}
        </div>
        <div className="flex items-center gap-1 border-t border-[var(--border)] p-2">
          <Button size="sm" variant="subtle" disabled={!usable.length} onClick={add}>
            <Plus size={14} aria-hidden /> Add condition
          </Button>
          {count ? (
            <Button size="sm" variant="subtle" className="ml-auto" onClick={() => onChange(null)}>
              Clear all
            </Button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function DatabaseButton({
  value,
  onSelect,
  exclude,
}: {
  value: { id: string; title: string; icon?: unknown } | null;
  onSelect: (db: { id: string; title: string; icon?: unknown }) => void;
  exclude?: string[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn("dops-pill", !value && "dops-pill-empty")}>
          {value?.icon ? (
            <PageIcon icon={value.icon as never} size={14} kind="database" />
          ) : (
            <Database size={14} className="shrink-0" aria-hidden />
          )}
          <span className="truncate">
            {value ? value.title || "Untitled" : "Choose a database"}
          </span>
          <ChevronDown size={14} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[340px] max-w-[calc(100vw-24px)] p-0">
        <SourcePicker
          title="Match against"
          placeholder="Search for a database…"
          exclude={exclude}
          onSelect={(db) => {
            setOpen(false);
            onSelect({ id: db.id, title: db.title, icon: db.icon });
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

export function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Tooltip label={label}>
      <button type="button" aria-label={label} className="dops-remove" onClick={onClick}>
        <X size={14} aria-hidden />
      </button>
    </Tooltip>
  );
}

export function AddButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" className="dops-add" onClick={onClick}>
      <Plus size={14} aria-hidden />
      {children}
    </button>
  );
}
