"use client";

import { cn } from "@/lib/cn";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Icon } from "@/ui/icon";
import { Check, Plus, Trash2 } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { isGroup } from "../filter-eval";
import {
  type DateValue,
  NO_VALUE_OPERATORS,
  OPERATOR_LABELS,
  operatorKind,
  operatorsFor,
} from "../operators";
import type { BaseField, FilterCondition, FilterGroup } from "../types";
import { useBase } from "./context";
import { defaultOperator } from "./grid/header";
import { FIELD_META } from "./meta";
import { SelectPicker, UserPicker } from "./pickers";

/** A `Select` drawn as a field: bordered, with the chevron at the far end. */
export const boxedSelectClass =
  "h-7 min-w-0 justify-between shadow-[inset_0_0_0_1px_var(--border)] [&>span:first-child]:truncate";
const selectClass = boxedSelectClass;

const conjunctionClass = "w-[62px] shrink-0 px-2 text-[14px] text-[var(--text-secondary)]";

const DATE_MODES: { value: DateValue["mode"]; label: string }[] = [
  { value: "today", label: "today" },
  { value: "tomorrow", label: "tomorrow" },
  { value: "yesterday", label: "yesterday" },
  { value: "this_week", label: "this week" },
  { value: "this_month", label: "this month" },
  { value: "past_week", label: "the past week" },
  { value: "past_month", label: "the past month" },
  { value: "past_year", label: "the past year" },
  { value: "next_week", label: "the next week" },
  { value: "next_month", label: "the next month" },
  { value: "days_ago", label: "number of days ago" },
  { value: "days_from_now", label: "number of days from now" },
  { value: "exact", label: "exact date" },
];

function ValueInput({
  field,
  condition,
  onChange,
}: { field: BaseField; condition: FilterCondition; onChange: (v: unknown) => void }) {
  const kind = operatorKind(field);
  if (NO_VALUE_OPERATORS.has(condition.operator)) return null;
  if (kind === "select" || kind === "multi" || kind === "user1") {
    const list = Array.isArray(condition.value)
      ? (condition.value as string[])
      : condition.value
        ? [String(condition.value)]
        : [];
    const isUser = field.type === "user" || kind === "user1";
    return (
      <ListValue
        field={field}
        isUser={isUser}
        value={list}
        onChange={(ids) =>
          onChange(
            condition.operator === "is" || condition.operator === "is_not" ? ids.slice(-1) : ids,
          )
        }
      />
    );
  }
  if (kind === "date") {
    const v = (condition.value as DateValue | undefined) ?? { mode: "today" };
    return (
      <div className="flex min-w-[96px] flex-1 gap-1.5">
        <Select
          value={v.mode}
          onValueChange={(mode) => onChange({ ...v, mode })}
          options={DATE_MODES}
          className={`${selectClass} min-w-0 flex-1`}
        />
        {v.mode === "exact" ? (
          <Input
            type="date"
            value={v.date ?? ""}
            aria-label="Date"
            onChange={(e) => onChange({ ...v, date: e.target.value })}
            className="h-7 w-[140px] shrink-0"
          />
        ) : v.mode === "days_ago" || v.mode === "days_from_now" ? (
          <Input
            type="number"
            min={0}
            value={v.days ?? 1}
            aria-label="Number of days"
            onChange={(e) => onChange({ ...v, days: Number(e.target.value) })}
            className="h-7 w-[70px] shrink-0 tabular-nums"
          />
        ) : null}
      </div>
    );
  }
  return (
    <Input
      value={
        condition.value === undefined || condition.value === null ? "" : String(condition.value)
      }
      type={kind === "number" ? "number" : "text"}
      placeholder="Value"
      aria-label="Value"
      onChange={(e) =>
        onChange(
          kind === "number"
            ? e.target.value === ""
              ? undefined
              : Number(e.target.value)
            : e.target.value,
        )
      }
      className="h-7 min-w-[96px] flex-1"
    />
  );
}

function ListValue({
  field,
  isUser,
  value,
  onChange,
}: { field: BaseField; isUser: boolean; value: string[]; onChange: (v: string[]) => void }) {
  const { memberById } = useBase();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="easel-hover flex h-7 min-w-[96px] flex-1 items-center gap-1 overflow-hidden rounded-[6px] px-2 text-left text-[14px] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]"
        >
          {value.length ? (
            isUser ? (
              <span className="truncate">
                {value
                  .map((id) => (id === "me" ? "Me" : (memberById.get(id)?.name ?? "Unknown")))
                  .join(", ")}
              </span>
            ) : (
              value.map((id) => {
                const o = field.config.options?.find((x) => x.id === id);
                return o ? (
                  <Chip key={id} color={o.color} className="shrink-0">
                    {o.name}
                  </Chip>
                ) : null;
              })
            )
          ) : (
            <span className="text-[var(--text-tertiary)]">Choose…</span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className="p-0">
        {isUser ? (
          <div>
            <div className="border-b border-[var(--border)] p-1">
              <button
                type="button"
                aria-pressed={value.includes("me")}
                className="easel-hover flex h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)]"
                onClick={() =>
                  onChange(
                    value.includes("me") ? value.filter((v) => v !== "me") : [...value, "me"],
                  )
                }
              >
                <span className="min-w-0 flex-1 truncate">
                  Me <span className="text-[var(--text-tertiary)]">· whoever is viewing</span>
                </span>
                {value.includes("me") ? (
                  <Check size={14} className="shrink-0 text-[var(--text-secondary)]" />
                ) : null}
              </button>
            </div>
            <UserPicker value={value} multiple onChange={onChange} />
          </div>
        ) : (
          <SelectPicker
            field={{ ...field, type: "multi_select" }}
            value={value}
            onChange={onChange}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function GroupEditor({
  group,
  fields,
  onChange,
  depth,
  onRemove,
}: {
  group: FilterGroup;
  fields: BaseField[];
  onChange: (g: FilterGroup) => void;
  depth: number;
  onRemove?: () => void;
}) {
  const filterable = fields.filter((f) => operatorsFor(f).length);
  const setAt = (i: number, c: FilterCondition | FilterGroup) =>
    onChange({ ...group, conditions: group.conditions.map((x, j) => (j === i ? c : x)) });
  const removeAt = (i: number) =>
    onChange({ ...group, conditions: group.conditions.filter((_, j) => j !== i) });
  const addCondition = () => {
    const f = filterable[0];
    if (!f) return;
    onChange({
      ...group,
      conditions: [...group.conditions, { fieldId: f.id, operator: defaultOperator(f) }],
    });
  };
  return (
    <div className={depth ? "rounded-[6px] bg-[var(--bg-hover)] p-2" : ""}>
      <div className="flex flex-col gap-1.5">
        {group.conditions.map((c, i) => {
          const conj =
            i === 0 ? (
              <span className={conjunctionClass}>Where</span>
            ) : i === 1 ? (
              <Select
                value={group.op}
                onValueChange={(op) => onChange({ ...group, op: op as "and" | "or" })}
                options={[
                  { value: "and", label: "And" },
                  { value: "or", label: "Or" },
                ]}
                className={`${selectClass} w-[62px] shrink-0`}
              />
            ) : (
              <span className={conjunctionClass}>{group.op === "and" ? "And" : "Or"}</span>
            );
          if (isGroup(c))
            return (
              <div key={i} className="flex items-start gap-1.5">
                {/* Lines the conjunction up with the first row inside the group's padding. */}
                <div className="mt-2 flex h-7 shrink-0 items-center">{conj}</div>
                <div className="min-w-0 flex-1">
                  <GroupEditor
                    group={c}
                    fields={fields}
                    depth={depth + 1}
                    onChange={(g) => setAt(i, g)}
                    onRemove={() => removeAt(i)}
                  />
                </div>
              </div>
            );
          const field = fields.find((f) => f.id === c.fieldId);
          return (
            <div key={i} className="flex items-center gap-1.5 max-sm:flex-wrap">
              {conj}
              <Select
                value={c.fieldId}
                onValueChange={(fieldId) => {
                  const f = fields.find((x) => x.id === fieldId)!;
                  setAt(i, { fieldId, operator: defaultOperator(f) });
                }}
                options={filterable.map((f) => ({
                  value: f.id,
                  label: f.name,
                  icon: (
                    <Icon
                      name={FIELD_META[f.type].icon}
                      size={14}
                      className="shrink-0 text-[var(--text-tertiary)]"
                    />
                  ),
                }))}
                className={`${selectClass} w-[150px] shrink-0`}
              />
              {field ? (
                <>
                  <Select
                    value={c.operator}
                    onValueChange={(operator) =>
                      setAt(i, {
                        ...c,
                        operator,
                        value: NO_VALUE_OPERATORS.has(operator) ? undefined : c.value,
                      })
                    }
                    options={operatorsFor(field).map((o) => ({
                      value: o,
                      label: OPERATOR_LABELS[o] ?? o,
                    }))}
                    className={`${selectClass} w-[130px] shrink-0`}
                  />
                  <ValueInput
                    field={field}
                    condition={c}
                    onChange={(value) => setAt(i, { ...c, value })}
                  />
                </>
              ) : (
                <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--text-tertiary)]">
                  This field was deleted
                </span>
              )}
              <Button
                size="iconSm"
                variant="subtle"
                aria-label="Remove condition"
                onClick={() => removeAt(i)}
              >
                <Trash2 size={14} />
              </Button>
            </div>
          );
        })}
      </div>
      <div className={cn("flex items-center gap-1", group.conditions.length > 0 && "mt-2")}>
        <Button size="sm" variant="subtle" disabled={!filterable.length} onClick={addCondition}>
          <Plus size={14} aria-hidden /> Add condition
        </Button>
        {depth < 2 ? (
          <Button
            size="sm"
            variant="subtle"
            disabled={!filterable.length}
            onClick={() => {
              const f = filterable[0];
              if (f)
                onChange({
                  ...group,
                  conditions: [
                    ...group.conditions,
                    { op: "and", conditions: [{ fieldId: f.id, operator: defaultOperator(f) }] },
                  ],
                });
            }}
          >
            <Plus size={14} aria-hidden /> Add group
          </Button>
        ) : null}
        {onRemove ? (
          <Button size="sm" variant="subtle" className="ml-auto" onClick={onRemove}>
            Remove group
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** A filter tree editor with nested and/or groups. */
export function FilterEditor({
  fields,
  value,
  onChange,
  empty = "No filters applied to this view",
}: {
  fields: BaseField[];
  value: FilterGroup | null;
  onChange: (f: FilterGroup | null) => void;
  empty?: string;
}) {
  const group = value ?? { op: "and" as const, conditions: [] };
  return (
    <div className="w-[min(640px,calc(100vw-32px))] p-3">
      {!group.conditions.length ? (
        <p className="mb-2 text-[13px] text-[var(--text-secondary)]">{empty}</p>
      ) : null}
      <GroupEditor
        group={group}
        fields={fields}
        depth={0}
        onChange={(g) => onChange(g.conditions.length ? g : null)}
      />
    </div>
  );
}
