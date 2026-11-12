"use client";

import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import {
  Menu,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@/ui/menu";
import { useEffect, useMemo, useState } from "react";
import { operatorKind } from "../../operators";
import type { AggregateFn, BaseField, ViewConfig } from "../../types";
import { COMPUTED_DIGITS, formatDateValue, formatNumberValue } from "../../values";
import { useBase } from "../context";
import type { QuerySpec } from "../records";
import { FOOTER_H, GUTTER } from "./layout";

export const AGGREGATE_LABELS: Record<AggregateFn, string> = {
  none: "None",
  count: "Count",
  empty: "Empty",
  filled: "Filled",
  percent_empty: "Percent empty",
  percent_filled: "Percent filled",
  unique: "Unique",
  sum: "Sum",
  avg: "Average",
  min: "Min",
  max: "Max",
  checked: "Checked",
  unchecked: "Unchecked",
};

export function aggregatesFor(field: BaseField): AggregateFn[] {
  const kind = operatorKind(field);
  if (kind === "checkbox") return ["none", "checked", "unchecked", "percent_filled"];
  if (kind === "number")
    return ["none", "sum", "avg", "min", "max", "empty", "filled", "unique", "percent_empty"];
  if (kind === "date") return ["none", "min", "max", "empty", "filled", "percent_empty"];
  if (field.type === "button" || !kind) return ["none"];
  return ["none", "empty", "filled", "unique", "percent_empty", "percent_filled"];
}

export function formatAggregate(
  field: BaseField,
  fn: AggregateFn,
  value: number | string | null,
  total: number,
): string {
  if (value === null || value === undefined) return "—";
  if (fn === "percent_empty" || fn === "percent_filled")
    return total ? `${Math.round((Number(value) / total) * 100)}%` : "0%";
  if (fn === "min" || fn === "max") {
    if (typeof value === "string" && operatorKind(field) === "date")
      return formatDateValue(field, value);
    return formatNumberValue(
      field.type === "rating" || field.type === "count" || field.type === "autonumber"
        ? { ...field, type: "number" }
        : field,
      Number(value),
    );
  }
  if (fn === "sum" || fn === "avg")
    return formatNumberValue(
      field.type === "rating" || field.type === "count" ? { ...field, type: "number" } : field,
      Number(value),
      // An average of whole numbers is rarely whole; two decimals read better than ten.
      fn === "avg" ? 2 : COMPUTED_DIGITS,
    );
  return Number(value).toLocaleString();
}

export function GridFooter(props: {
  tableId: string;
  total: number | null;
  fields: BaseField[];
  widths: number[];
  lefts: number[];
  colStart: number;
  colEnd: number;
  totalWidth: number;
  config: ViewConfig;
  onConfig: (patch: Partial<ViewConfig>) => void;
  spec: QuerySpec;
  version: number;
}) {
  const { baseId, canEdit } = useBase();
  const aggregates = props.config.aggregates ?? {};
  const active = useMemo(
    () => Object.fromEntries(Object.entries(aggregates).filter(([, fn]) => fn !== "none")),
    [aggregates],
  );
  const [values, setValues] = useState<Record<string, number | string | null>>({});
  const key = JSON.stringify([active, props.spec.filter, props.spec.search, props.total]);
  // Aggregates are computed in SQL over the whole view, refreshed after edits settle.
  useEffect(() => {
    if (!Object.keys(active).length) return;
    const timer = setTimeout(() => {
      apiPost<{ values: Record<string, number | string | null> }>(
        `/api/bases/${baseId}/tables/${props.tableId}/aggregate`,
        {
          filter: props.spec.filter,
          search: props.spec.search || undefined,
          aggregates: active,
        },
      )
        .then((r) => setValues(r.values))
        .catch(() => {});
    }, 400);
    return () => clearTimeout(timer);
  }, [key, props.version, baseId, props.tableId]);

  const total = props.total ?? 0;
  const cell = (i: number) => {
    const field = props.fields[i]!;
    const fn = aggregates[field.id] ?? "none";
    const options = aggregatesFor(field);
    const sticky = i === 0;
    return (
      <div
        key={field.id}
        className="group/foot absolute top-0 flex h-full items-center justify-end border-r border-t border-[var(--border)] bg-[var(--bg-primary)] px-2 text-[12px]"
        style={
          sticky
            ? { position: "sticky", left: GUTTER, width: props.widths[i], flexShrink: 0, zIndex: 1 }
            : { left: props.lefts[i], width: props.widths[i] }
        }
      >
        {sticky ? (
          <span className="mr-auto shrink-0 whitespace-nowrap text-[var(--text-secondary)] tabular-nums">
            {props.total === null
              ? ""
              : `${total.toLocaleString()} record${total === 1 ? "" : "s"}`}
          </span>
        ) : null}
        {options.length > 1 && canEdit ? (
          <Menu modal={false}>
            <MenuTrigger asChild>
              <button
                type="button"
                aria-label={
                  fn === "none"
                    ? `Summarise ${field.name}`
                    : `${field.name}: ${AGGREGATE_LABELS[fn]} ${formatAggregate(field, fn, values[field.id] ?? null, total)}`
                }
                className={cn(
                  "easel-hover flex h-6 min-w-0 items-center gap-1 rounded-[8px] px-1.5 hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]",
                  fn === "none" &&
                    "opacity-0 group-hover/foot:opacity-100 group-focus-within/foot:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100",
                )}
              >
                {fn === "none" ? (
                  <span className="text-[var(--text-tertiary)]">Summarise</span>
                ) : (
                  <>
                    <span className="shrink-0 text-[var(--text-tertiary)]">
                      {AGGREGATE_LABELS[fn]}
                    </span>
                    <span className="truncate font-medium tabular-nums text-[var(--text-primary)]">
                      {formatAggregate(field, fn, values[field.id] ?? null, total)}
                    </span>
                  </>
                )}
              </button>
            </MenuTrigger>
            <MenuContent align="end">
              <MenuLabel>Summarise</MenuLabel>
              <MenuRadioGroup
                value={fn}
                onValueChange={(o) =>
                  props.onConfig({ aggregates: { ...aggregates, [field.id]: o as AggregateFn } })
                }
              >
                {options.map((o) => (
                  <MenuRadioItem key={o} value={o}>
                    {AGGREGATE_LABELS[o]}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuContent>
          </Menu>
        ) : fn !== "none" ? (
          <span className="flex min-w-0 items-center gap-1 px-1.5">
            <span className="shrink-0 text-[var(--text-tertiary)]">{AGGREGATE_LABELS[fn]}</span>
            <span className="truncate font-medium tabular-nums">
              {formatAggregate(field, fn, values[field.id] ?? null, total)}
            </span>
          </span>
        ) : null}
      </div>
    );
  };
  const cells = [cell(0)];
  for (let i = Math.max(1, props.colStart); i < props.colEnd; i++) cells.push(cell(i));
  return (
    <div
      className="sticky bottom-0 z-[8] flex"
      style={{ height: FOOTER_H, width: props.totalWidth }}
    >
      <div
        className="absolute left-0 top-0 h-full border-t border-[var(--border)] bg-[var(--bg-primary)]"
        style={{ width: props.totalWidth }}
      />
      <div
        className="sticky left-0 z-[2] h-full shrink-0 border-r border-t border-[var(--border)] bg-[var(--bg-primary)]"
        style={{ width: GUTTER }}
      />
      {cells}
    </div>
  );
}
