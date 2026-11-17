"use client";

import { cn } from "@/lib/cn";
import { readStorage, writeStorage } from "@/lib/storage";
import { Button } from "@/ui/button";
import { Dialog, DialogContent } from "@/ui/dialog";
import { EmptyState } from "@/ui/empty-state";
import { Icon } from "@/ui/icon";
import { ArrowRight, Code2, Combine, Download, Filter, Plus, Search, X } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { countConditions } from "../filter-eval";
import {
  type Assignment,
  type AssignmentValue,
  type BaseFillSpec,
  type BaseQuerySpec,
  type FillStep,
  KEEP_LABELS,
  KEEP_OPTIONS,
  MATCH_MODES,
  MATCH_MODE_LABELS,
  type MatchCondition,
  type QueryKeep,
  type QueryPage,
  type QueryRow,
  checkFillSpec,
  checkQuerySpec,
  defaultMatchMode,
  isWritable,
  queryText,
} from "../query";
import type { BaseField, FilterGroup } from "../types";
import { valueToText } from "../values";
import { basePost } from "./api";
import { CellView } from "./cell-view";
import { useBase } from "./context";
import { FilterEditor, boxedSelectClass } from "./filter-editor";
import { FIELD_META } from "./meta";

type Mode = "find" | "fill";

type Draft = {
  mode: Mode;
  tableId: string;
  filter: FilterGroup | null;
  matchTableId: string;
  matchFilter: FilterGroup | null;
  on: MatchCondition[];
  keep: QueryKeep;
  shown: string[];
  assignments: Assignment[];
  multiple: "first" | "skip";
};

const NONE = "none";
const PAGE = 100;
const UNDO_LIMIT = 5000;
const EXPORT_LIMIT = 20_000;

const VALUE_KINDS: { value: AssignmentValue["kind"]; label: string; needsMatch?: boolean }[] = [
  { value: "match", label: "the match’s", needsMatch: true },
  { value: "field", label: "this record’s" },
  { value: "constant", label: "the value" },
  { value: "link", label: "a link to the match", needsMatch: true },
  { value: "clear", label: "nothing (clear it)" },
];

const number = (n: number) => n.toLocaleString("en-GB");
const plural = (n: number, one: string, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="w-[112px] shrink-0 pt-1 text-[14px] leading-5 text-[var(--text-secondary)]">
        {label}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

function FilterButton({
  fields,
  value,
  onChange,
}: {
  fields: BaseField[];
  value: FilterGroup | null;
  onChange: (filter: FilterGroup | null) => void;
}) {
  const count = countConditions(value);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "easel-hover flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[13px] data-[state=open]:bg-[var(--bg-hover)]",
            count
              ? "bg-[var(--accent-bg)] text-[var(--accent-text)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
          )}
        >
          <Filter size={14} aria-hidden />
          {count ? plural(count, "filter") : "All records"}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start">
        <FilterEditor
          fields={fields}
          value={value}
          onChange={onChange}
          empty="No filters: every record is included"
        />
      </PopoverContent>
    </Popover>
  );
}

function FieldSelect({
  fields,
  value,
  onChange,
  placeholder,
}: {
  fields: BaseField[];
  value: string;
  onChange: (fieldId: string) => void;
  placeholder: string;
}) {
  return (
    <Select
      className={cn(boxedSelectClass, "max-w-[220px]")}
      value={value}
      onValueChange={onChange}
      placeholder={placeholder}
      options={fields.map((f) => ({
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
    />
  );
}

const csvCell = (text: string) => (/[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

export function QueryDialog({
  tableId,
  filter,
  onClose,
}: {
  /** The table the dialog was opened from, and that view's filter, as a starting point. */
  tableId: string;
  filter?: FilterGroup | null;
  onClose: () => void;
}) {
  const { bundle, baseId, canEdit, fieldsOf, table, bumpData, memberById } = useBase();
  const { toast } = useToast();
  const storageKey = `easel-base-query:${baseId}`;

  const [draft, setDraft] = useState<Draft>(() => {
    const blank: Draft = {
      mode: "find",
      tableId,
      filter: filter ?? null,
      matchTableId: NONE,
      matchFilter: null,
      on: [],
      keep: "all",
      shown: [],
      assignments: [],
      multiple: "first",
    };
    try {
      const stored = JSON.parse(readStorage(storageKey) ?? "null") as Draft | null;
      // The last query is offered again only when it was about this table.
      if (stored && stored.tableId === tableId)
        return { ...blank, ...stored, mode: canEdit ? stored.mode : "find" };
    } catch {}
    return blank;
  });
  const patch = useCallback((next: Partial<Draft>) => setDraft((d) => ({ ...d, ...next })), []);

  useEffect(() => {
    writeStorage(storageKey, JSON.stringify(draft));
  }, [storageKey, draft]);

  const left = table(draft.tableId);
  const right = draft.matchTableId === NONE ? undefined : table(draft.matchTableId);
  const leftFields = useMemo(() => fieldsOf(draft.tableId), [fieldsOf, draft.tableId]);
  const rightFields = useMemo(() => (right ? fieldsOf(right.id) : []), [fieldsOf, right]);
  const matchable = (fields: BaseField[]) =>
    fields.filter((f) => f.type !== "button" && f.type !== "attachment");

  const spec = useMemo<BaseQuerySpec>(
    () => ({
      tableId: draft.tableId,
      filter: draft.filter,
      match: right
        ? {
            tableId: right.id,
            filter: draft.matchFilter,
            on: draft.on.filter((c) => c.left && c.right),
          }
        : null,
      keep: right ? draft.keep : "all",
    }),
    [draft, right],
  );
  const fillSpec = useMemo<BaseFillSpec>(
    () => ({ ...spec, keep: "all", assignments: draft.assignments, multiple: draft.multiple }),
    [spec, draft.assignments, draft.multiple],
  );
  const problem =
    draft.mode === "find"
      ? checkQuerySpec(spec, bundle.tables, bundle.fields)
      : checkFillSpec(fillSpec, bundle.tables, bundle.fields);
  const specKey = JSON.stringify(draft.mode === "find" ? spec : fillSpec);

  /* ---- Find ---- */
  const [page, setPage] = useState<QueryPage | null>(null);
  const [rows, setRows] = useState<QueryRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const request = useRef(0);

  /* ---- Fill ---- */
  const [preview, setPreview] = useState<FillStep | null>(null);
  const [running, setRunning] = useState<{ scanned: number; changed: number } | null>(null);
  const [showText, setShowText] = useState(false);

  useEffect(() => {
    if (problem) {
      setPage(null);
      setRows([]);
      setPreview(null);
      setFailed(null);
      return;
    }
    const id = ++request.current;
    setLoading(true);
    setFailed(null);
    const timer = setTimeout(async () => {
      try {
        const counts = await basePost<QueryPage>(`/api/bases/${baseId}/query`, {
          spec,
          limit: draft.mode === "find" ? PAGE : 1,
        });
        const step =
          draft.mode === "fill"
            ? await basePost<FillStep>(`/api/bases/${baseId}/query/fill`, {
                spec: fillSpec,
                dryRun: true,
              })
            : null;
        if (id !== request.current) return;
        setPage(counts);
        setRows(counts.rows);
        setPreview(step);
      } catch (error) {
        if (id !== request.current) return;
        setFailed(error instanceof Error && error.message ? error.message : "The query failed");
      } finally {
        if (id === request.current) setLoading(false);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [specKey, problem, baseId, draft.mode]);

  // A preview that covered every record and found nothing to change leaves nothing to run.
  const nothingToDo =
    !!preview && !!page && preview.changed === 0 && page.counts.total <= preview.scanned;

  const inScope = page
    ? spec.keep === "matched"
      ? page.counts.matched
      : spec.keep === "unmatched"
        ? page.counts.total - page.counts.matched
        : spec.keep === "several"
          ? page.counts.several
          : page.counts.total
    : 0;

  const loadMore = async () => {
    setLoading(true);
    try {
      const next = await basePost<QueryPage>(`/api/bases/${baseId}/query`, {
        spec,
        offset: rows.length,
        limit: PAGE,
      });
      setRows((prev) => [...prev, ...next.rows]);
    } catch (error) {
      toast(error instanceof Error && error.message ? error.message : "Could not load more", {
        tone: "error",
      });
    } finally {
      setLoading(false);
    }
  };

  const shownRight = rightFields.filter((f) => draft.shown.includes(f.id));
  const columns = useMemo(() => {
    const primary = leftFields.find((f) => f.id === left?.primaryFieldId);
    const rest = leftFields.filter((f) => f.id !== primary?.id && f.type !== "button");
    return primary ? [primary, ...rest] : rest;
  }, [leftFields, left]);
  const rightPrimary = rightFields.find((f) => f.id === right?.primaryFieldId);
  const userName = (id: string) => memberById.get(id)?.name ?? id;
  const fieldById = (id: string) => bundle.fields.find((f) => f.id === id);

  const [exporting, setExporting] = useState(false);
  const download = async () => {
    setExporting(true);
    try {
      const all: QueryRow[] = [];
      while (all.length < Math.min(inScope, EXPORT_LIMIT)) {
        const next = await basePost<QueryPage>(`/api/bases/${baseId}/query`, {
          spec,
          offset: all.length,
          limit: 500,
        });
        if (!next.rows.length) break;
        all.push(...next.rows);
      }
      const header = [
        ...columns.map((f) => f.name),
        ...shownRight.map((f) => `${right?.name}: ${f.name}`),
      ];
      const lines = all.map((row) =>
        [
          ...columns.map((f) => valueToText(f, row.cells[f.id], { userName, fieldById })),
          ...shownRight.map((f) => valueToText(f, row.match?.cells[f.id], { userName, fieldById })),
        ]
          .map(csvCell)
          .join(","),
      );
      const blob = new Blob([[header.map(csvCell).join(","), ...lines].join("\n")], {
        type: "text/csv;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${left?.name ?? "query"}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      if (inScope > EXPORT_LIMIT) toast(`Downloaded the first ${number(EXPORT_LIMIT)} records`);
    } catch (error) {
      toast(error instanceof Error && error.message ? error.message : "Could not download", {
        tone: "error",
      });
    } finally {
      setExporting(false);
    }
  };

  const undo = async (undoRows: FillStep["undo"]) => {
    try {
      let restored = 0;
      for (let i = 0; i < undoRows.length; i += 500) {
        const res = await basePost<{ restored: number }>(`/api/bases/${baseId}/query/fill`, {
          undo: { tableId: draft.tableId, rows: undoRows.slice(i, i + 500) },
        });
        restored += res.restored;
      }
      bumpData();
      toast(`Put back ${plural(restored, "record")}`);
    } catch (error) {
      toast(error instanceof Error && error.message ? error.message : "Could not undo", {
        tone: "error",
      });
    }
  };

  const run = async () => {
    if (problem || running) return;
    setRunning({ scanned: 0, changed: 0 });
    const undoRows: FillStep["undo"] = [];
    let cursor: number | null = null;
    let scanned = 0;
    let changed = 0;
    let unconverted = 0;
    try {
      for (;;) {
        const step: FillStep = await basePost<FillStep>(`/api/bases/${baseId}/query/fill`, {
          spec: fillSpec,
          cursor,
        });
        scanned += step.scanned;
        changed += step.changed;
        unconverted += step.unconverted;
        if (undoRows.length < UNDO_LIMIT) undoRows.push(...step.undo);
        setRunning({ scanned, changed });
        cursor = step.cursor;
        if (step.done) break;
      }
      bumpData();
      const note = unconverted
        ? `. ${plural(unconverted, "value")} could not be converted and ${unconverted === 1 ? "was" : "were"} left alone`
        : "";
      toast(`Updated ${plural(changed, "record")}${note}`, {
        tone: "success",
        duration: 10_000,
        action:
          changed && changed <= UNDO_LIMIT
            ? { label: "Undo", onClick: () => void undo(undoRows) }
            : undefined,
      });
      onClose();
    } catch (error) {
      bumpData();
      toast(
        `${error instanceof Error && error.message ? error.message : "The update failed"}${changed ? `. ${plural(changed, "record")} had already been updated` : ""}`,
        { tone: "error" },
      );
      setRunning(null);
    }
  };

  /* ---- Editing the draft ---- */
  const setTable = (id: string) =>
    patch({
      tableId: id,
      filter: null,
      on: [],
      assignments: [],
      matchTableId: draft.matchTableId === id ? NONE : draft.matchTableId,
    });
  const setMatchTable = (id: string) => {
    const other = id === NONE ? [] : fieldsOf(id);
    const primaryLeft = leftFields.find((f) => f.id === left?.primaryFieldId);
    const primaryRight = other.find((f) => f.id === table(id)?.primaryFieldId);
    // Start from the likeliest key: a field with the same name on both sides, else the names.
    const twin = matchable(leftFields).find((l) =>
      other.some((r) => r.name.toLowerCase() === l.name.toLowerCase() && r.type !== "button"),
    );
    const twinRight = twin
      ? other.find((r) => r.name.toLowerCase() === twin.name.toLowerCase())
      : undefined;
    const first = twin && twinRight ? [twin, twinRight] : [primaryLeft, primaryRight];
    patch({
      matchTableId: id,
      matchFilter: null,
      shown: [],
      keep: "all",
      on:
        id === NONE || !first[0] || !first[1]
          ? []
          : [{ left: first[0].id, right: first[1].id, mode: defaultMatchMode(first[0], first[1]) }],
      assignments: draft.assignments.filter(
        (a) => a.value.kind !== "match" && a.value.kind !== "link",
      ),
    });
  };
  const setCondition = (i: number, next: Partial<MatchCondition>) =>
    patch({ on: draft.on.map((c, j) => (j === i ? { ...c, ...next } : c)) });
  const setAssignment = (i: number, next: Partial<Assignment>) =>
    patch({ assignments: draft.assignments.map((a, j) => (j === i ? { ...a, ...next } : a)) });

  const writable = leftFields.filter(isWritable);
  const addAssignment = () => {
    const free = writable.filter((f) => !draft.assignments.some((a) => a.fieldId === f.id));
    // The name and the fields the match reads are the least likely things to overwrite.
    const target =
      free.find((f) => f.id !== left?.primaryFieldId && !draft.on.some((c) => c.left === f.id)) ??
      free[0];
    if (!target) return;
    const linkable = target.type === "link" && right && target.config.tableId === right.id;
    const twin = rightFields.find((f) => f.name.toLowerCase() === target.name.toLowerCase());
    patch({
      assignments: [
        ...draft.assignments,
        {
          fieldId: target.id,
          write: "overwrite",
          value: linkable
            ? { kind: "link" }
            : right
              ? { kind: "match", fieldId: (twin ?? rightFields[0])?.id ?? "" }
              : { kind: "constant", text: "" },
        },
      ],
    });
  };

  const text = queryText(
    draft.mode === "find" ? spec : fillSpec,
    bundle.tables,
    bundle.fields,
    draft.shown,
  );

  return (
    <Dialog open onOpenChange={(open) => (open || running ? null : onClose())}>
      <DialogContent maxWidth={1040} className="flex h-[min(85vh,780px)] flex-col">
        <div className="shrink-0 px-5 pt-4">
          <DialogPrimitive.Title className="flex items-center gap-2 pr-10 text-[16px] font-semibold">
            <Combine size={16} aria-hidden className="text-[var(--text-tertiary)]" />
            Query
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="mt-1 pr-10 text-[13px] text-[var(--text-secondary)]">
            {draft.mode === "find"
              ? "Find records, on their own or matched against another table."
              : "Fill fields from a matching record in another table, another field, or a value."}
          </DialogPrimitive.Description>
          <div
            role="tablist"
            aria-label="What the query does"
            className="mt-3 flex gap-1 border-b border-[var(--border)]"
          >
            {(["find", "fill"] as const).map((mode) =>
              mode === "fill" && !canEdit ? null : (
                <button
                  key={mode}
                  type="button"
                  role="tab"
                  aria-selected={draft.mode === mode}
                  onClick={() => patch({ mode })}
                  className={cn(
                    "easel-hover relative flex h-9 items-center gap-1.5 px-1.5 text-[14px] font-medium",
                    draft.mode === mode
                      ? "text-[var(--text-primary)]"
                      : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]",
                  )}
                >
                  {mode === "find" ? "Find records" : "Fill fields"}
                  {draft.mode === mode ? (
                    <span
                      aria-hidden
                      className="absolute inset-x-1.5 -bottom-px h-0.5 rounded-full bg-[var(--text-primary)]"
                    />
                  ) : null}
                </button>
              ),
            )}
          </div>
        </div>

        <div className="easel-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="flex shrink-0 flex-col gap-2 px-5 py-3">
            <Row label={draft.mode === "find" ? "From" : "For records in"}>
              <Select
                className={boxedSelectClass}
                value={draft.tableId}
                onValueChange={setTable}
                options={bundle.tables.map((t) => ({ value: t.id, label: t.name }))}
              />
              <FilterButton
                fields={leftFields}
                value={draft.filter}
                onChange={(next) => patch({ filter: next })}
              />
            </Row>

            <Row label="Match with">
              <Select
                className={boxedSelectClass}
                value={draft.matchTableId}
                onValueChange={setMatchTable}
                options={[
                  { value: NONE, label: "No other table" },
                  ...bundle.tables
                    .filter((t) => t.id !== draft.tableId)
                    .map((t) => ({ value: t.id, label: t.name })),
                ]}
              />
              {right ? (
                <FilterButton
                  fields={rightFields}
                  value={draft.matchFilter}
                  onChange={(next) => patch({ matchFilter: next })}
                />
              ) : null}
            </Row>

            {right && left ? (
              <Row label="Where">
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  {draft.on.map((c, i) => (
                    <div
                      key={`${i}:${c.left}:${c.right}`}
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      <FieldSelect
                        fields={matchable(leftFields)}
                        value={c.left}
                        placeholder={`Field of ${left.name}`}
                        onChange={(id) =>
                          setCondition(i, {
                            left: id,
                            mode: defaultMatchMode(
                              leftFields.find((f) => f.id === id),
                              rightFields.find((f) => f.id === c.right),
                            ),
                          })
                        }
                      />
                      <Select
                        className={boxedSelectClass}
                        value={c.mode}
                        onValueChange={(mode) =>
                          setCondition(i, { mode: mode as MatchCondition["mode"] })
                        }
                        options={MATCH_MODES.map((m) => ({
                          value: m,
                          label: MATCH_MODE_LABELS[m],
                        }))}
                      />
                      <FieldSelect
                        fields={matchable(rightFields)}
                        value={c.right}
                        placeholder={`Field of ${right.name}`}
                        onChange={(id) => setCondition(i, { right: id })}
                      />
                      {draft.on.length > 1 ? (
                        <Tooltip label="Remove condition">
                          <Button
                            size="iconSm"
                            variant="subtle"
                            aria-label="Remove condition"
                            onClick={() => patch({ on: draft.on.filter((_, j) => j !== i) })}
                          >
                            <X size={14} />
                          </Button>
                        </Tooltip>
                      ) : null}
                    </div>
                  ))}
                  {draft.on.length < 3 ? (
                    <Button
                      size="sm"
                      variant="subtle"
                      className="self-start"
                      onClick={() =>
                        patch({
                          on: [...draft.on, { left: "", right: "", mode: "ignore_case" }],
                        })
                      }
                    >
                      <Plus size={14} />{" "}
                      {draft.on.length ? "And another condition" : "Add a condition"}
                    </Button>
                  ) : null}
                </div>
              </Row>
            ) : null}

            {draft.mode === "find" && right ? (
              <>
                <Row label="Keep">
                  <Select
                    className={boxedSelectClass}
                    value={draft.keep}
                    onValueChange={(keep) => patch({ keep: keep as QueryKeep })}
                    options={KEEP_OPTIONS.map((k) => ({ value: k, label: KEEP_LABELS[k] }))}
                  />
                </Row>
                <Row label="Also show">
                  {rightFields
                    .filter((f) => f.type !== "button")
                    .map((f) => {
                      const on = draft.shown.includes(f.id);
                      return (
                        <button
                          key={f.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() =>
                            patch({
                              shown: on
                                ? draft.shown.filter((id) => id !== f.id)
                                : [...draft.shown, f.id],
                            })
                          }
                          className={cn(
                            "easel-hover flex h-6 items-center gap-1 rounded-[6px] border px-1.5 text-[12px]",
                            on
                              ? "border-transparent bg-[var(--accent-bg)] text-[var(--accent-text)]"
                              : "border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
                          )}
                        >
                          <Icon name={FIELD_META[f.type].icon} size={14} />
                          {f.name}
                        </button>
                      );
                    })}
                </Row>
              </>
            ) : null}

            {draft.mode === "fill" ? (
              <>
                <Row label="Set">
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    {draft.assignments.map((a, i) => {
                      const target = leftFields.find((f) => f.id === a.fieldId);
                      const kinds = VALUE_KINDS.filter(
                        (k) =>
                          (!k.needsMatch || right) &&
                          (target?.type === "link"
                            ? k.value === "link" || k.value === "clear"
                            : k.value !== "link"),
                      );
                      return (
                        <div key={a.fieldId || i} className="flex flex-wrap items-center gap-1.5">
                          <FieldSelect
                            fields={writable}
                            value={a.fieldId}
                            placeholder="Field"
                            onChange={(id) => {
                              const next = leftFields.find((f) => f.id === id);
                              setAssignment(i, {
                                fieldId: id,
                                value:
                                  next?.type === "link"
                                    ? right && next.config.tableId === right.id
                                      ? { kind: "link" }
                                      : { kind: "clear" }
                                    : a.value.kind === "link"
                                      ? { kind: "constant", text: "" }
                                      : a.value,
                              });
                            }}
                          />
                          <span className="text-[13px] text-[var(--text-tertiary)]">to</span>
                          <Select
                            className={boxedSelectClass}
                            value={a.value.kind}
                            onValueChange={(kind) =>
                              setAssignment(i, {
                                value:
                                  kind === "match"
                                    ? { kind: "match", fieldId: rightFields[0]?.id ?? "" }
                                    : kind === "field"
                                      ? {
                                          kind: "field",
                                          fieldId:
                                            leftFields.find((f) => f.id !== a.fieldId)?.id ?? "",
                                        }
                                      : kind === "constant"
                                        ? { kind: "constant", text: "" }
                                        : kind === "link"
                                          ? { kind: "link" }
                                          : { kind: "clear" },
                              })
                            }
                            options={kinds.map((k) => ({ value: k.value, label: k.label }))}
                          />
                          {a.value.kind === "match" ? (
                            <FieldSelect
                              fields={rightFields.filter((f) => f.type !== "button")}
                              value={a.value.fieldId}
                              placeholder={`Field of ${right?.name ?? "the match"}`}
                              onChange={(id) =>
                                setAssignment(i, { value: { kind: "match", fieldId: id } })
                              }
                            />
                          ) : a.value.kind === "field" ? (
                            <FieldSelect
                              fields={leftFields.filter(
                                (f) => f.id !== a.fieldId && f.type !== "button",
                              )}
                              value={a.value.fieldId}
                              placeholder="Field"
                              onChange={(id) =>
                                setAssignment(i, { value: { kind: "field", fieldId: id } })
                              }
                            />
                          ) : a.value.kind === "constant" ? (
                            <Input
                              className="h-7 w-[200px]"
                              value={a.value.text}
                              placeholder="Value"
                              aria-label={`Value for ${target?.name ?? "the field"}`}
                              onChange={(e) =>
                                setAssignment(i, {
                                  value: { kind: "constant", text: e.target.value },
                                })
                              }
                            />
                          ) : null}
                          {a.value.kind !== "clear" ? (
                            <Select
                              className={boxedSelectClass}
                              value={a.write}
                              onValueChange={(write) =>
                                setAssignment(i, { write: write as Assignment["write"] })
                              }
                              options={[
                                { value: "overwrite", label: "overwriting" },
                                { value: "fill_empty", label: "only where empty" },
                              ]}
                            />
                          ) : null}
                          <Tooltip label="Remove">
                            <Button
                              size="iconSm"
                              variant="subtle"
                              aria-label={`Stop setting ${target?.name ?? "this field"}`}
                              onClick={() =>
                                patch({ assignments: draft.assignments.filter((_, j) => j !== i) })
                              }
                            >
                              <X size={14} />
                            </Button>
                          </Tooltip>
                        </div>
                      );
                    })}
                    {draft.assignments.length < Math.min(20, writable.length) ? (
                      <Button
                        size="sm"
                        variant="subtle"
                        className="self-start"
                        onClick={addAssignment}
                      >
                        <Plus size={14} />{" "}
                        {draft.assignments.length ? "Set another field" : "Choose a field to fill"}
                      </Button>
                    ) : null}
                  </div>
                </Row>
                {right ? (
                  <Row label="If many match">
                    <Select
                      className={boxedSelectClass}
                      value={draft.multiple}
                      onValueChange={(multiple) =>
                        patch({ multiple: multiple as Draft["multiple"] })
                      }
                      options={[
                        { value: "first", label: "Use the first match" },
                        { value: "skip", label: "Leave the record alone" },
                      ]}
                    />
                  </Row>
                ) : null}
              </>
            ) : null}

            <Row label="">
              <button
                type="button"
                aria-expanded={showText}
                onClick={() => setShowText((v) => !v)}
                className="easel-hover -ml-1.5 flex h-7 items-center gap-1.5 rounded-[6px] px-1.5 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                <Code2 size={14} aria-hidden /> {showText ? "Hide query" : "Show as query"}
              </button>
            </Row>
            {showText ? (
              <pre className="easel-scroll overflow-x-auto rounded-[6px] bg-[var(--bg-secondary)] px-3 py-2.5 font-mono text-[12px] leading-[18px] text-[var(--text-secondary)]">
                {text || "Choose a table to start."}
              </pre>
            ) : null}
          </div>

          <div className="mx-5 mb-4 flex min-h-[160px] flex-1 flex-col overflow-hidden rounded-[8px] border border-[var(--border)]">
            {problem ? (
              <EmptyState compact className="flex-1" icon={<Search size={16} />} title={problem} />
            ) : failed ? (
              <EmptyState
                compact
                className="flex-1"
                icon={<Search size={16} />}
                title="The query could not run"
                description={failed}
              />
            ) : !page ? (
              <div className="flex-1 p-3" aria-busy>
                <div className="easel-skeleton h-4 w-48" />
                <div className="easel-skeleton mt-3 h-4 w-full" />
                <div className="easel-skeleton mt-2 h-4 w-3/4" />
              </div>
            ) : (
              <>
                <div
                  className="flex h-9 shrink-0 items-center gap-2 border-b border-[var(--border)] px-3 text-[12px] tabular-nums text-[var(--text-secondary)]"
                  aria-live="polite"
                >
                  <span className="font-medium text-[var(--text-primary)]">
                    {plural(page.counts.total, "record")}
                  </span>
                  {right ? (
                    <>
                      <span>· {number(page.counts.matched)} with a match</span>
                      <span>· {number(page.counts.total - page.counts.matched)} without</span>
                      {page.counts.several ? (
                        <span>· {number(page.counts.several)} with several</span>
                      ) : null}
                    </>
                  ) : null}
                  {draft.mode === "find" && inScope ? (
                    <Button
                      size="xs"
                      variant="subtle"
                      className="ml-auto"
                      loading={exporting}
                      onClick={() => void download()}
                    >
                      <Download size={14} /> Download CSV
                    </Button>
                  ) : null}
                </div>
                {draft.mode === "find" ? (
                  rows.length ? (
                    <div
                      className={cn(
                        "easel-scroll min-h-0 flex-1 overflow-auto transition-opacity",
                        loading && "opacity-60",
                      )}
                    >
                      <table className="w-max min-w-full border-separate border-spacing-0 text-[14px]">
                        <thead>
                          <tr>
                            {columns.map((f) => (
                              <th
                                key={f.id}
                                scope="col"
                                className="sticky top-0 z-[1] h-8 min-w-[140px] max-w-[260px] border-b border-r border-[var(--border)] bg-[var(--bg-primary)] px-2 text-left text-[12px] font-medium text-[var(--text-tertiary)]"
                              >
                                <span className="flex items-center gap-1.5 truncate">
                                  <Icon name={FIELD_META[f.type].icon} size={14} />
                                  {f.name}
                                </span>
                              </th>
                            ))}
                            {right ? (
                              <th
                                scope="col"
                                className="sticky top-0 z-[1] h-8 min-w-[160px] border-b border-r border-[var(--border)] bg-[var(--bg-secondary)] px-2 text-left text-[12px] font-medium text-[var(--text-tertiary)]"
                              >
                                <span className="flex items-center gap-1.5 truncate">
                                  <ArrowRight size={14} aria-hidden />
                                  {right.name}
                                </span>
                              </th>
                            ) : null}
                            {shownRight.map((f) => (
                              <th
                                key={f.id}
                                scope="col"
                                className="sticky top-0 z-[1] h-8 min-w-[140px] max-w-[260px] border-b border-r border-[var(--border)] bg-[var(--bg-secondary)] px-2 text-left text-[12px] font-medium text-[var(--text-tertiary)]"
                              >
                                <span className="flex items-center gap-1.5 truncate">
                                  <Icon name={FIELD_META[f.type].icon} size={14} />
                                  {f.name}
                                </span>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((row) => (
                            <tr key={row.id} className="easel-row-hover hover:bg-[var(--bg-hover)]">
                              {columns.map((f, i) => (
                                <td
                                  key={f.id}
                                  className={cn(
                                    "h-[33px] min-w-[140px] max-w-[260px] border-b border-r border-[var(--border)] px-2",
                                    i === 0 && "font-medium",
                                  )}
                                >
                                  <div className="flex min-w-0 items-center overflow-hidden">
                                    <CellView field={f} value={row.cells[f.id]} />
                                  </div>
                                </td>
                              ))}
                              {right ? (
                                <td className="h-[33px] min-w-[160px] max-w-[260px] border-b border-r border-[var(--border)] px-2">
                                  {row.match ? (
                                    <span className="flex min-w-0 items-center gap-1.5">
                                      <span className="truncate">
                                        {(rightPrimary
                                          ? valueToText(
                                              rightPrimary,
                                              row.match.cells[rightPrimary.id],
                                              {
                                                userName,
                                              },
                                            )
                                          : "") || `#${row.match.id}`}
                                      </span>
                                      {row.matches > 1 ? (
                                        <Tooltip
                                          label={`${number(row.matches)} records match; this is the first`}
                                        >
                                          <span className="shrink-0 rounded-[4px] bg-[var(--bg-hover)] px-1 text-[11px] tabular-nums text-[var(--text-secondary)]">
                                            +{number(row.matches - 1)}
                                          </span>
                                        </Tooltip>
                                      ) : null}
                                    </span>
                                  ) : (
                                    <span className="text-[13px] text-[var(--text-tertiary)]">
                                      No match
                                    </span>
                                  )}
                                </td>
                              ) : null}
                              {shownRight.map((f) => (
                                <td
                                  key={f.id}
                                  className="h-[33px] min-w-[140px] max-w-[260px] border-b border-r border-[var(--border)] px-2"
                                >
                                  <div className="flex min-w-0 items-center overflow-hidden">
                                    <CellView field={f} value={row.match?.cells[f.id]} />
                                  </div>
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {rows.length < inScope ? (
                        <div className="sticky left-0 flex justify-center p-2">
                          <Button
                            size="sm"
                            variant="subtle"
                            loading={loading}
                            onClick={() => void loadMore()}
                          >
                            Show more ({number(inScope - rows.length)} left)
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <EmptyState
                      compact
                      className="flex-1"
                      icon={<Search size={16} />}
                      title="No records match this query"
                      description="Loosen a filter, or change what the match keeps."
                    />
                  )
                ) : preview ? (
                  <div
                    className={cn(
                      "easel-scroll min-h-0 flex-1 overflow-auto",
                      loading && "opacity-60",
                    )}
                  >
                    <p className="px-3 pt-2.5 text-[13px] text-[var(--text-secondary)]">
                      {preview.changed
                        ? page.counts.total > preview.scanned
                          ? `Of the first ${number(preview.scanned)} records, ${number(preview.changed)} would change.`
                          : `${plural(preview.changed, "record")} would change.`
                        : page.counts.total > preview.scanned
                          ? `Nothing changes in the first ${number(preview.scanned)} records; later ones may.`
                          : "Nothing would change: every record already holds these values."}
                      {preview.skippedSeveral
                        ? ` ${plural(preview.skippedSeveral, "record")} with several matches left alone.`
                        : ""}
                      {preview.unconverted
                        ? ` ${plural(preview.unconverted, "value")} cannot be converted and will be left alone.`
                        : ""}
                      {preview.newOptions.length
                        ? ` Adds ${plural(preview.newOptions.length, "option")}: ${preview.newOptions.slice(0, 5).join(", ")}${preview.newOptions.length > 5 ? "…" : ""}.`
                        : ""}
                    </p>
                    {preview.sample.length ? (
                      <table className="mt-2 w-full border-separate border-spacing-0 text-[13px]">
                        <thead>
                          <tr className="text-left text-[12px] font-medium text-[var(--text-tertiary)]">
                            <th
                              scope="col"
                              className="h-8 border-y border-[var(--border)] px-3 font-medium"
                            >
                              Record
                            </th>
                            <th
                              scope="col"
                              className="h-8 border-y border-[var(--border)] px-3 font-medium"
                            >
                              Field
                            </th>
                            <th
                              scope="col"
                              className="h-8 border-y border-[var(--border)] px-3 font-medium"
                            >
                              Now
                            </th>
                            <th
                              scope="col"
                              className="h-8 border-y border-[var(--border)] px-3 font-medium"
                            >
                              After
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {preview.sample.flatMap((change) =>
                            change.cells.map((cell, i) => (
                              <tr key={`${change.id}:${cell.fieldId}`}>
                                <td className="h-8 max-w-[240px] truncate border-b border-[var(--border)] px-3 font-medium">
                                  {i === 0 ? change.label || `#${change.id}` : ""}
                                </td>
                                <td className="h-8 max-w-[180px] truncate border-b border-[var(--border)] px-3 text-[var(--text-secondary)]">
                                  {leftFields.find((f) => f.id === cell.fieldId)?.name}
                                </td>
                                <td className="h-8 max-w-[220px] truncate border-b border-[var(--border)] px-3 text-[var(--text-tertiary)]">
                                  {cell.before || "Empty"}
                                </td>
                                <td className="h-8 max-w-[220px] truncate border-b border-[var(--border)] px-3">
                                  {cell.after || (
                                    <span className="text-[var(--text-tertiary)]">Empty</span>
                                  )}
                                </td>
                              </tr>
                            )),
                          )}
                        </tbody>
                      </table>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border)] px-5 py-3">
          {running ? (
            <span
              className="mr-auto text-[13px] tabular-nums text-[var(--text-secondary)]"
              aria-live="polite"
            >
              Checked {number(running.scanned)} of {number(page?.counts.total ?? 0)} ·{" "}
              {number(running.changed)} updated
            </span>
          ) : null}
          <Button variant="outline" disabled={!!running} onClick={onClose}>
            {draft.mode === "find" ? "Close" : "Cancel"}
          </Button>
          {draft.mode === "fill" ? (
            <Button
              variant="primary"
              loading={!!running}
              disabled={!!problem || !!failed || !preview || loading || nothingToDo}
              onClick={() => void run()}
            >
              Update records
            </Button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
