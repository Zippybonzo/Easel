"use client";

import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Icon } from "@/ui/icon";
import { Plus, Trash2 } from "@/ui/icons";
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

const selectClass = "h-7 shadow-[inset_0_0_0_1px_var(--border)]";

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
      <div className="flex min-w-0 flex-1 gap-1">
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
            onChange={(e) => onChange({ ...v, date: e.target.value })}
            className="h-7 w-[140px]"
          />
        ) : v.mode === "days_ago" || v.mode === "days_from_now" ? (
          <Input
            type="number"
            min={0}
            value={v.days ?? 1}
            onChange={(e) => onChange({ ...v, days: Number(e.target.value) })}
            className="h-7 w-[70px]"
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
      placeholder="Enter a value"
      onChange={(e) =>
        onChange(
          kind === "number"
            ? e.target.value === ""
              ? undefined
              : Number(e.target.value)
            : e.target.value,
        )
      }
      className="h-7 min-w-0 flex-1"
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
          className="easel-hover flex h-7 min-w-0 flex-1 items-center gap-1 overflow-hidden rounded-[8px] px-2 text-[13px] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)]"
        >
          {value.length ? (
            value.map((id) =>
              isUser ? (
                <span key={id} className="truncate">
                  {id === "me" ? "Me" : (memberById.get(id)?.name ?? "Unknown")}
                </span>
              ) : (
                (() => {
                  const o = field.config.options?.find((x) => x.id === id);
                  return o ? (
                    <Chip key={id} color={o.color}>
                      {o.name}
                    </Chip>
                  ) : null;
                })()
              ),
            )
          ) : (
            <span className="text-[var(--text-tertiary)]">Pick…</span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className="p-0">
        {isUser ? (
          <div>
            <button
              type="button"
              className="easel-hover flex h-[30px] w-full items-center gap-2 border-b border-[var(--border)] px-3 text-left text-[14px] hover:bg-[var(--bg-hover)]"
              onClick={() =>
                onChange(value.includes("me") ? value.filter((v) => v !== "me") : [...value, "me"])
              }
            >
              Me (whoever is viewing) {value.includes("me") ? "✓" : ""}
            </button>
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
    <div className={depth ? "rounded-[10px] bg-[var(--bg-hover)] p-2" : ""}>
      <div className="flex flex-col gap-1.5">
        {group.conditions.map((c, i) => {
          const conj =
            i === 0 ? (
              <span className="w-[62px] shrink-0 px-1 text-[13px] text-[var(--text-secondary)]">
                Where
              </span>
            ) : i === 1 ? (
              <Select
                value={group.op}
                onValueChange={(op) => onChange({ ...group, op: op as "and" | "or" })}
                options={[
                  { value: "and", label: "and" },
                  { value: "or", label: "or" },
                ]}
                className={`${selectClass} w-[62px] shrink-0`}
              />
            ) : (
              <span className="w-[62px] shrink-0 px-1 text-[13px] text-[var(--text-secondary)]">
                {group.op}
              </span>
            );
          if (isGroup(c))
            return (
              <div key={i} className="flex items-start gap-1.5">
                {conj}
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
            <div key={i} className="flex items-center gap-1.5">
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
                  icon: <Icon name={FIELD_META[f.type].icon} size={14} />,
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
                <span className="flex-1 text-[13px] text-[var(--text-tertiary)]">
                  Deleted field
                </span>
              )}
              <Button
                size="iconSm"
                variant="subtle"
                aria-label="Remove condition"
                onClick={() => removeAt(i)}
              >
                <Trash2 size={13} />
              </Button>
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex items-center gap-1">
        <Button size="sm" variant="subtle" onClick={addCondition}>
          <Plus size={14} /> Add condition
        </Button>
        {depth < 2 ? (
          <Button
            size="sm"
            variant="subtle"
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
            <Plus size={14} /> Add group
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
        <p className="mb-2 text-[13px] text-[var(--text-tertiary)]">{empty}</p>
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
