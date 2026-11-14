"use client";

import { cn } from "@/lib/cn";
import { notionColors } from "@/lib/colors";
import { Button } from "@/ui/button";
import { ExternalLink, Plus, Trash2, X } from "@/ui/icons";
import { Checkbox, Input, Select, Switch, Textarea } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { Tooltip } from "@/ui/tooltip";
import { useEffect, useRef } from "react";
import {
  DEFAULT_PAGE_SIZE,
  asQuestion,
  autoColumns,
  recordTableId,
  tableDefaults,
  toPublicField,
} from "../../apps";
import type { AutomationDTO } from "../../automations";
import { FORM_FIELD_TYPES, type FormDTO } from "../../forms";
import {
  type ButtonAction,
  type ElementConfig,
  type ElementType,
  type InterfaceDTO,
  type InterfaceElement,
  type InterfaceLayout,
  PAGE_RECORD,
  type RecordOpen,
} from "../../interfaces";
import { operatorKind } from "../../operators";
import { DATE_BUCKETS, type DateBucket } from "../../time-series";
import type { BaseField } from "../../types";
import { useBase } from "../context";
import { Question } from "../forms/form-renderer";

export const ELEMENT_META: Record<
  ElementType,
  { label: string; icon: string; w: number; h: number; hint: string }
> = {
  list: { label: "Record list", icon: "List", w: 12, h: 9, hint: "Search, sort and open records" },
  detail: { label: "Record detail", icon: "PanelRight", w: 6, h: 9, hint: "One record, editable" },
  form: { label: "Form", icon: "ClipboardList", w: 6, h: 12, hint: "Add a record" },
  button: { label: "Button", icon: "MousePointerClick", w: 3, h: 2, hint: "Act on a record" },
  filter: { label: "Filter control", icon: "Filter", w: 3, h: 2, hint: "Narrow lists and charts" },
  kanban: { label: "Kanban", icon: "SquareKanban", w: 12, h: 9, hint: "Records by stage" },
  number: { label: "Number", icon: "Hash", w: 3, h: 3, hint: "A count or a total" },
  chart: { label: "Chart", icon: "BarChart3", w: 6, h: 7, hint: "Bars, lines and slices" },
  heading: { label: "Heading", icon: "Heading1", w: 12, h: 1, hint: "A section title" },
  text: { label: "Text", icon: "Type", w: 6, h: 2, hint: "A few words of guidance" },
  divider: { label: "Divider", icon: "Minus", w: 12, h: 1, hint: "A line between sections" },
};

/** Panels that carry a title of their own (headings and text are their own title). */
export const TITLED = new Set<ElementType>([
  "number",
  "chart",
  "list",
  "kanban",
  "detail",
  "filter",
]);

const ACTION_LABELS: Record<ButtonAction, string> = {
  form: "Open a form",
  update: "Update the record",
  delete: "Delete the record",
  automation: "Run an automation",
  page: "Go to a page",
  url: "Open a web address",
};

const box = "h-8 w-full shadow-[inset_0_0_0_1px_var(--border)]";
const label = "mb-1 block text-[12px] font-medium text-[var(--text-secondary)]";
const note = "mt-1 block text-[12px] leading-4 text-[var(--text-tertiary)] [text-wrap:pretty]";
const switchRow = "flex min-h-7 cursor-pointer items-center justify-between gap-3 text-[13px]";

function FieldChips({
  fields,
  chosen,
  onChange,
}: { fields: BaseField[]; chosen: string[]; onChange: (ids: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {fields.map((f) => {
        const on = chosen.includes(f.id);
        return (
          <button
            key={f.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? chosen.filter((x) => x !== f.id) : [...chosen, f.id])}
            className={cn(
              "easel-hover block h-[22px] max-w-full truncate rounded-[4px] px-2 text-[12px] leading-[22px]",
              on
                ? "bg-[var(--accent-fill)] text-white hover:bg-[var(--accent-fill-hover)]"
                : "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:bg-[var(--bg-active)]",
            )}
          >
            {f.name}
          </button>
        );
      })}
    </div>
  );
}

export type SettingsHelpers = {
  /** Makes a form for a table and answers with it. */
  createForm: (tableId: string) => Promise<FormDTO | null>;
  /** Makes a record page for a table and answers with its id. */
  createRecordPage: (tableId: string) => Promise<string | null>;
  /** Makes an automation started by a button on a table's records. */
  createAutomation: (tableId: string, name: string) => Promise<AutomationDTO | null>;
  /** Links to the place another part of the base is edited. */
  hrefFor: (tab: "forms" | "automations", id: string) => string;
};

export function ElementSettings({
  el,
  page,
  pages,
  automations,
  forms,
  onChange,
  onRemove,
  onClose,
  focusTitle,
  helpers,
}: {
  el: InterfaceElement;
  page: { id: string; layout: InterfaceLayout };
  pages: InterfaceDTO[];
  automations: AutomationDTO[];
  forms: FormDTO[];
  onChange: (e: InterfaceElement) => void;
  onRemove: () => void;
  onClose: () => void;
  /** Bumped each time "Rename" is chosen; 0 means the title box should not grab focus. */
  focusTitle: number;
  helpers: SettingsHelpers;
}) {
  const { bundle, fieldsOf, viewsOf } = useBase();
  const titleRef = useRef<HTMLInputElement>(null);
  // "Rename" puts the caret in the title box with its text selected. The menu that asked for
  // it hands focus back to its button as it closes, so this waits for that to finish.
  useEffect(() => {
    if (!focusTitle) return;
    const timer = setTimeout(() => {
      titleRef.current?.focus();
      titleRef.current?.select();
    }, 120);
    return () => clearTimeout(timer);
  }, [focusTitle, el.id]);
  const c = el.config;
  const set = (patch: Partial<ElementConfig>) => onChange({ ...el, config: { ...c, ...patch } });
  const needsTable = ["number", "chart", "list", "kanban", "filter"].includes(el.type);
  const sources = page.layout.elements.filter((p) => p.type === "list" || p.type === "kanban");
  const onRecordPage = !!page.layout.recordTableId;
  const pageDef = { id: page.id, name: "", layout: page.layout };
  const recordTable = recordTableId(pageDef, el);
  const tableId = needsTable ? (c.tableId ?? null) : recordTable;
  const fields = tableId ? fieldsOf(tableId) : [];
  const table = bundle.tables.find((t) => t.id === tableId);
  const primaryId = table?.primaryFieldId ?? null;
  const groupField = fields.find((f) => f.id === c.groupFieldId);
  const groupIsDate = !!groupField && operatorKind(groupField) === "date";
  const sourceOptions = [
    ...(onRecordPage ? [{ value: PAGE_RECORD, label: "This page’s record" }] : []),
    ...sources.map((p) => ({
      value: p.id,
      label: `Selected in ${
        p.config.title ||
        `${bundle.tables.find((t) => t.id === p.config.tableId)?.name ?? "a"} ${p.type === "list" ? "list" : "kanban"}`
      }`,
    })),
  ];
  const recordSource = (
    <label>
      <span className={label}>Which record</span>
      <Select
        value={c.sourceElementId ?? ""}
        placeholder={sourceOptions.length ? "Pick a record" : "Add a list to this page first"}
        disabled={!sourceOptions.length}
        onValueChange={(v) =>
          set({ sourceElementId: v, fieldIds: [], editableFieldIds: [], values: {} })
        }
        options={sourceOptions}
        className={box}
      />
    </label>
  );
  const recordPages = pages.filter(
    (p) => p.id !== page.id && p.layout.recordTableId && p.layout.recordTableId === c.tableId,
  );
  const navPages = pages.filter((p) => p.id !== page.id && !p.layout.recordTableId);
  const action: ButtonAction = c.action ?? "automation";
  const formsHere = forms;
  const chosenForm = forms.find((f) => f.id === c.formId);
  const writable = fields.filter((f) => FORM_FIELD_TYPES.has(f.type));
  const usableAutomations = automations.filter(
    (a) =>
      a.trigger.type === "schedule" ||
      a.trigger.type === "webhook" ||
      (a.trigger.type === "button" && (!recordTable || a.trigger.tableId === recordTable)),
  );
  const chosenAutomation = automations.find((a) => a.id === c.automationId);

  const setOpen = async (v: RecordOpen) => {
    if (v !== "panel" && v !== "page") return set({ open: v });
    let target: string | null =
      recordPages.find((p) => p.id === c.targetPageId)?.id ?? recordPages[0]?.id ?? null;
    if (!target && c.tableId) target = await helpers.createRecordPage(c.tableId);
    set({ open: target ? v : "select", targetPageId: target ?? null });
  };

  return (
    <aside className="easel-peek easel-scroll flex w-[300px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-[var(--border)] p-4 max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-30 max-md:w-[min(320px,100vw)] max-md:bg-[var(--bg-primary)] max-md:shadow-[var(--shadow-popover)]">
      <div className="flex items-center">
        <span className="text-[14px] font-medium">{ELEMENT_META[el.type].label}</span>
        <Tooltip label="Close settings">
          <Button
            size="iconSm"
            variant="subtle"
            className="ml-auto"
            aria-label="Close settings"
            onClick={onClose}
          >
            <X size={14} aria-hidden />
          </Button>
        </Tooltip>
      </div>
      {TITLED.has(el.type) ? (
        <label>
          <span className={label}>Title</span>
          <Input
            ref={titleRef}
            value={c.title ?? ""}
            placeholder="Automatic"
            onChange={(e) => set({ title: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        </label>
      ) : null}
      {el.type === "heading" || el.type === "text" ? (
        <label>
          <span className={label}>Text</span>
          {el.type === "text" ? (
            <Textarea
              rows={5}
              value={c.text ?? ""}
              onChange={(e) => set({ text: e.target.value })}
            />
          ) : (
            <Input value={c.text ?? ""} onChange={(e) => set({ text: e.target.value })} />
          )}
        </label>
      ) : null}
      {needsTable ? (
        <>
          <label>
            <span className={label}>Table</span>
            <Select
              value={c.tableId ?? ""}
              placeholder="Pick a table"
              // A new table brings its own sensible setup: a grouping, a stack, a filter field.
              onValueChange={(v) =>
                set({ ...tableDefaults(el.type, v, bundle), open: "select", targetPageId: null })
              }
              options={bundle.tables.map((t) => ({ value: t.id, label: t.name }))}
              className={box}
            />
          </label>
          {c.tableId && el.type !== "filter" ? (
            <label>
              <span className={label}>Records from view</span>
              <Select
                value={c.viewId ?? "all"}
                onValueChange={(v) => set({ viewId: v === "all" ? null : v })}
                options={[
                  { value: "all", label: "All records" },
                  ...viewsOf(c.tableId).map((v) => ({ value: v.id, label: v.name })),
                ]}
                className={box}
              />
              {c.viewId ? (
                <span className={note}>
                  The view’s filter and order apply. Visitors cannot get around them.
                </span>
              ) : null}
            </label>
          ) : null}
        </>
      ) : null}
      {(el.type === "number" || el.type === "chart") && c.tableId ? (
        <>
          <label>
            <span className={label}>Measure</span>
            <Select
              value={c.fn ?? "count"}
              onValueChange={(v) => set({ fn: v as never })}
              options={[
                { value: "count", label: "Count of records" },
                { value: "sum", label: "Sum" },
                { value: "avg", label: "Average" },
                { value: "min", label: "Minimum" },
                { value: "max", label: "Maximum" },
              ]}
              className={box}
            />
          </label>
          {c.fn && c.fn !== "count" ? (
            <label>
              <span className={label}>Of field</span>
              <Select
                value={c.valueFieldId ?? ""}
                placeholder="Pick a number field"
                onValueChange={(v) => set({ valueFieldId: v })}
                options={fields
                  .filter((f) =>
                    [
                      "number",
                      "currency",
                      "percent",
                      "rating",
                      "count",
                      "rollup",
                      "autonumber",
                    ].includes(f.type),
                  )
                  .map((f) => ({ value: f.id, label: f.name }))}
                className={box}
              />
            </label>
          ) : null}
        </>
      ) : null}
      {el.type === "number" ? (
        <label>
          <span className={label}>Show as</span>
          <Select
            value={c.format ?? "plain"}
            onValueChange={(v) => set({ format: v as never })}
            options={[
              { value: "plain", label: "Number" },
              { value: "currency", label: "Currency" },
              { value: "percent", label: "Percent" },
            ]}
            className={box}
          />
        </label>
      ) : null}
      {el.type === "chart" && c.tableId ? (
        <>
          <label>
            <span className={label}>Group by</span>
            <Select
              value={c.groupFieldId ?? ""}
              placeholder="Pick a field"
              onValueChange={(v) => {
                const picked = fields.find((f) => f.id === v);
                // A date reads best as a trend: by month, as a line, unless already chosen.
                const dated = !!picked && operatorKind(picked) === "date";
                set({
                  groupFieldId: v,
                  bucket: dated ? (c.bucket ?? "month") : null,
                  cumulative: dated ? c.cumulative : false,
                  chart: dated && (!c.chart || c.chart === "bar") && !c.bucket ? "line" : c.chart,
                });
              }}
              options={fields
                .filter((f) => !["button", "long_text", "attachment"].includes(f.type))
                .map((f) => ({ value: f.id, label: f.name }))}
              className={box}
            />
          </label>
          {groupIsDate ? (
            <>
              <label>
                <span className={label}>One point per</span>
                <Select
                  value={c.bucket ?? "date"}
                  onValueChange={(v) =>
                    set({
                      bucket: v === "date" ? null : (v as DateBucket),
                      cumulative: v === "date" ? false : c.cumulative,
                    })
                  }
                  options={[
                    { value: "date", label: "Each date" },
                    ...DATE_BUCKETS.map((b) => ({ value: b.value, label: b.label })),
                  ]}
                  className={box}
                />
              </label>
              {c.bucket && (!c.fn || c.fn === "count" || c.fn === "sum") ? (
                <label className="flex items-center gap-2 text-[13px]">
                  <Checkbox
                    checked={!!c.cumulative}
                    onCheckedChange={(v) => set({ cumulative: !!v })}
                  />
                  Cumulative (running total over time)
                </label>
              ) : null}
            </>
          ) : null}
          <label>
            <span className={label}>Chart</span>
            <Select
              value={c.chart ?? "bar"}
              onValueChange={(v) => set({ chart: v as never })}
              options={[
                { value: "bar", label: "Bar" },
                { value: "line", label: "Line" },
                { value: "area", label: "Area" },
                { value: "pie", label: "Pie" },
                { value: "donut", label: "Donut" },
              ]}
              className={box}
            />
          </label>
        </>
      ) : null}
      {el.type === "detail" ? recordSource : null}
      {(el.type === "list" || el.type === "kanban" || el.type === "detail") && tableId ? (
        <div>
          <span className={label}>{el.type === "detail" ? "Fields shown" : "Columns"}</span>
          <FieldChips
            fields={fields.filter((f) => f.type !== "button" && f.id !== primaryId)}
            chosen={c.fieldIds ?? []}
            onChange={(ids) => set({ fieldIds: ids })}
          />
          <p className={note}>
            {c.fieldIds?.length
              ? "Only these are sent to people using the app."
              : el.type === "detail"
                ? "None picked shows every field."
                : el.type === "kanban"
                  ? "None picked shows the record’s name."
                  : `None picked shows ${
                      autoColumns(fields, primaryId)
                        .map((f) => f.name)
                        .join(", ") || "the record’s name"
                    }.`}
          </p>
        </div>
      ) : null}
      {el.type === "detail" && tableId ? (
        <div>
          <span className={label}>People can edit</span>
          <FieldChips
            fields={writable}
            chosen={c.editableFieldIds ?? []}
            onChange={(ids) => set({ editableFieldIds: ids })}
          />
          <p className={note}>
            {c.editableFieldIds?.length
              ? "An Edit button appears for people allowed to change records."
              : "Nothing picked: the record is read only."}
          </p>
        </div>
      ) : null}
      {el.type === "list" && c.tableId ? (
        <>
          <label className={switchRow}>
            Search box
            <Switch
              checked={c.searchable !== false}
              onCheckedChange={(v) => set({ searchable: v })}
            />
          </label>
          <label className={switchRow}>
            Sort by clicking a column
            <Switch checked={c.sortable !== false} onCheckedChange={(v) => set({ sortable: v })} />
          </label>
          <label>
            <span className={label}>Starts sorted by</span>
            <div className="flex gap-1">
              <Select
                value={c.sorts?.[0]?.fieldId ?? "__view"}
                onValueChange={(v) =>
                  set({
                    sorts: v === "__view" ? [] : [{ fieldId: v, dir: c.sorts?.[0]?.dir ?? "asc" }],
                  })
                }
                options={[
                  { value: "__view", label: c.viewId ? "The view’s order" : "The table’s order" },
                  ...fields
                    .filter((f) => f.type !== "button")
                    .map((f) => ({ value: f.id, label: f.name })),
                ]}
                className={cn(box, "min-w-0 flex-1")}
              />
              {c.sorts?.[0] ? (
                <Select
                  value={c.sorts[0].dir}
                  onValueChange={(v) =>
                    set({ sorts: [{ fieldId: c.sorts![0]!.fieldId, dir: v as "asc" | "desc" }] })
                  }
                  options={[
                    { value: "asc", label: "A → Z" },
                    { value: "desc", label: "Z → A" },
                  ]}
                  className={cn(box, "w-[92px] shrink-0")}
                />
              ) : null}
            </div>
          </label>
          <label>
            <span className={label}>Rows per page</span>
            <Select
              value={String(c.pageSize ?? DEFAULT_PAGE_SIZE)}
              onValueChange={(v) => set({ pageSize: Number(v) })}
              options={[10, 25, 50, 100].map((n) => ({ value: String(n), label: String(n) }))}
              className={box}
            />
          </label>
        </>
      ) : null}
      {(el.type === "list" || el.type === "kanban") && c.tableId ? (
        <>
          <label>
            <span className={label}>When a record is clicked</span>
            <Select
              value={c.open ?? "select"}
              onValueChange={(v) => void setOpen(v as RecordOpen)}
              options={[
                { value: "panel", label: "Open it in a side panel" },
                { value: "page", label: "Open it as a page" },
                { value: "select", label: "Select it (for details on this page)" },
                { value: "none", label: "Nothing" },
              ]}
              className={box}
            />
          </label>
          {c.open === "panel" || c.open === "page" ? (
            <label>
              <span className={label}>Record page</span>
              <Select
                value={c.targetPageId ?? ""}
                placeholder="Pick a record page"
                onValueChange={(v) => set({ targetPageId: v })}
                options={recordPages.map((p) => ({ value: p.id, label: p.name }))}
                className={box}
              />
              <span className={note}>
                What the record looks like when opened: its fields, what can be edited, its buttons.
                Edit that page to change it.
              </span>
            </label>
          ) : null}
        </>
      ) : null}
      {el.type === "kanban" && c.tableId ? (
        <label>
          <span className={label}>Stack by</span>
          <Select
            value={c.stackFieldId ?? ""}
            placeholder="Pick a single select"
            onValueChange={(v) => set({ stackFieldId: v })}
            options={fields
              .filter((f) => f.type === "single_select")
              .map((f) => ({ value: f.id, label: f.name }))}
            className={box}
          />
        </label>
      ) : null}
      {el.type === "filter" && c.tableId ? (
        <label>
          <span className={label}>Filter by</span>
          <Select
            value={c.filterFieldId ?? ""}
            placeholder="Pick a field"
            onValueChange={(v) => set({ filterFieldId: v })}
            options={fields
              .filter((f) =>
                [
                  "text",
                  "long_text",
                  "email",
                  "url",
                  "phone",
                  "single_select",
                  "multi_select",
                  "checkbox",
                  "date",
                  "number",
                  "currency",
                ].includes(f.type),
              )
              .map((f) => ({ value: f.id, label: f.name }))}
            className={box}
          />
          <span className={note}>
            Applies to every element on this page that shows the same table.
          </span>
        </label>
      ) : null}
      {el.type === "button" ? (
        <label>
          <span className={label}>When pressed</span>
          <Select
            value={action}
            onValueChange={(v) =>
              set({
                action: v as ButtonAction,
                ...(["update", "delete", "automation"].includes(v) && !c.sourceElementId
                  ? { sourceElementId: sourceOptions[0]?.value ?? null }
                  : {}),
              })
            }
            options={(Object.keys(ACTION_LABELS) as ButtonAction[]).map((a) => ({
              value: a,
              label: ACTION_LABELS[a],
            }))}
            className={box}
          />
        </label>
      ) : null}
      {el.type === "form" || (el.type === "button" && action === "form") ? (
        <div>
          <span className={label}>Form</span>
          <div className="flex gap-1">
            <Select
              value={c.formId ?? ""}
              placeholder={formsHere.length ? "Pick a form" : "No forms yet"}
              disabled={!formsHere.length}
              onValueChange={(v) => set({ formId: v })}
              options={formsHere.map((f) => ({
                value: f.id,
                label: f.name || "Untitled form",
              }))}
              className={cn(box, "min-w-0 flex-1")}
            />
            <Menu modal={false}>
              <Tooltip label="New form">
                <MenuTrigger asChild>
                  <Button size="icon" variant="subtle" className="h-8 w-8" aria-label="New form">
                    <Plus size={15} aria-hidden />
                  </Button>
                </MenuTrigger>
              </Tooltip>
              <MenuContent align="end">
                {bundle.tables.map((t) => (
                  <MenuItem
                    key={t.id}
                    onSelect={async () => {
                      const form = await helpers.createForm(t.id);
                      if (form) set({ formId: form.id });
                    }}
                  >
                    New form for {t.name}
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>
          </div>
          {chosenForm ? (
            <a
              href={helpers.hrefFor("forms", chosenForm.id)}
              // A new tab, so the page being built stays as it is.
              target="_blank"
              rel="noreferrer"
              className="easel-hover mt-1.5 inline-flex items-center gap-1 text-[12px] text-[var(--accent-text)] hover:underline"
            >
              Edit its questions <ExternalLink size={12} aria-hidden />
            </a>
          ) : null}
          {el.type === "form" ? (
            <label className={cn(switchRow, "mt-2")}>
              Show the form’s title
              <Switch checked={!c.hideTitle} onCheckedChange={(v) => set({ hideTitle: !v })} />
            </label>
          ) : null}
          <p className={note}>
            Records go to “
            {bundle.tables.find((t) => t.id === chosenForm?.tableId)?.name ?? "the form’s table"}”.
            Only the form’s questions can be filled in.
          </p>
        </div>
      ) : null}
      {el.type === "button" && (action === "update" || action === "delete") ? recordSource : null}
      {el.type === "button" && action === "update" && recordTable ? (
        <div>
          <span className={label}>Set these values</span>
          <div className="flex flex-col gap-2">
            {Object.entries(c.values ?? {}).map(([fieldId, value]) => {
              const field = writable.find((f) => f.id === fieldId);
              if (!field) return null;
              return (
                <div key={fieldId} className="rounded-[8px] border border-[var(--border)] p-2">
                  <div className="flex items-start gap-1">
                    <div className="min-w-0 flex-1">
                      <Question
                        compact
                        q={asQuestion(toPublicField(field))}
                        value={value}
                        onChange={(v) => set({ values: { ...(c.values ?? {}), [fieldId]: v } })}
                      />
                    </div>
                    <Button
                      size="iconSm"
                      variant="subtle"
                      aria-label={`Do not set ${field.name}`}
                      onClick={() => {
                        const next = { ...(c.values ?? {}) };
                        delete next[fieldId];
                        set({ values: next });
                      }}
                    >
                      <X size={12} aria-hidden />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
          <Menu modal={false}>
            <MenuTrigger asChild>
              <Button size="sm" variant="subtle" className="mt-1.5">
                <Plus size={14} aria-hidden /> Add a field
              </Button>
            </MenuTrigger>
            <MenuContent align="start" className="max-h-[280px]">
              {writable
                .filter((f) => !(f.id in (c.values ?? {})))
                .map((f) => (
                  <MenuItem
                    key={f.id}
                    onSelect={() =>
                      set({
                        values: {
                          ...(c.values ?? {}),
                          [f.id]:
                            f.type === "checkbox"
                              ? true
                              : f.type === "single_select"
                                ? (f.config.options?.[0]?.id ?? null)
                                : null,
                        },
                      })
                    }
                  >
                    {f.name}
                  </MenuItem>
                ))}
            </MenuContent>
          </Menu>
          <p className={note}>
            Pressing the button writes exactly these values to the record, nothing else.
          </p>
        </div>
      ) : null}
      {el.type === "button" && action === "automation" ? (
        <div>
          <span className={label}>Automation</span>
          <div className="flex gap-1">
            <Select
              value={c.automationId ?? ""}
              placeholder={usableAutomations.length ? "Pick an automation" : "None yet"}
              disabled={!usableAutomations.length}
              onValueChange={(v) => {
                const picked = automations.find((a) => a.id === v);
                set({ automationId: v, label: c.label || picked?.name });
              }}
              options={usableAutomations.map((a) => ({
                value: a.id,
                label: `${a.name}${a.enabled ? "" : " (off)"}`,
              }))}
              className={cn(box, "min-w-0 flex-1")}
            />
            <Tooltip
              label="New automation"
              description={
                recordTable
                  ? "Started by this button, for the record it is pressed on"
                  : "Pick which record the button works on first"
              }
            >
              <Button
                size="icon"
                variant="subtle"
                className="h-8 w-8"
                aria-label="New automation"
                disabled={!recordTable}
                onClick={async () => {
                  if (!recordTable) return;
                  const made = await helpers.createAutomation(
                    recordTable,
                    c.label?.trim() || "Button pressed",
                  );
                  if (made) set({ automationId: made.id, label: c.label || made.name });
                }}
              >
                <Plus size={15} aria-hidden />
              </Button>
            </Tooltip>
          </div>
          {chosenAutomation ? (
            <a
              href={helpers.hrefFor("automations", chosenAutomation.id)}
              // A new tab, so the page being built stays as it is.
              target="_blank"
              rel="noreferrer"
              className="easel-hover mt-1.5 inline-flex items-center gap-1 text-[12px] text-[var(--accent-text)] hover:underline"
            >
              {chosenAutomation.steps.length ? "Edit its steps" : "Add its steps"}{" "}
              <ExternalLink size={12} aria-hidden />
            </a>
          ) : null}
          <div className="mt-2">{recordSource}</div>
          <p className={note}>
            {chosenAutomation?.trigger.type === "button"
              ? "Runs for the record the button is pressed on; its steps can read every field of it."
              : "Automations started by a button get the record. Scheduled and webhook automations just run."}
          </p>
        </div>
      ) : null}
      {el.type === "button" && action === "page" ? (
        <label>
          <span className={label}>Page</span>
          <Select
            value={c.targetPageId ?? ""}
            placeholder={navPages.length ? "Pick a page" : "No other pages yet"}
            disabled={!navPages.length}
            onValueChange={(v) => {
              const picked = pages.find((p) => p.id === v);
              set({ targetPageId: v, label: c.label || picked?.name });
            }}
            options={navPages.map((p) => ({ value: p.id, label: p.name }))}
            className={box}
          />
        </label>
      ) : null}
      {el.type === "button" && action === "url" ? (
        <label>
          <span className={label}>Web address</span>
          <Input
            value={c.url ?? ""}
            placeholder="https://"
            inputMode="url"
            onChange={(e) => set({ url: e.target.value })}
          />
        </label>
      ) : null}
      {el.type === "button" ? (
        <>
          <label>
            <span className={label}>Label</span>
            <Input
              value={c.label ?? ""}
              placeholder="Automatic"
              maxLength={60}
              onChange={(e) => set({ label: e.target.value })}
            />
          </label>
          {action === "update" || action === "delete" || action === "automation" ? (
            <>
              <label>
                <span className={label}>
                  {action === "delete" ? "Question asked first" : "Ask before running (optional)"}
                </span>
                <Input
                  value={c.confirm ?? ""}
                  placeholder={action === "delete" ? "Delete this record?" : "No question"}
                  maxLength={300}
                  onChange={(e) => set({ confirm: e.target.value })}
                />
              </label>
              <label>
                <span className={label}>Message afterwards</span>
                <Input
                  value={c.done ?? ""}
                  placeholder="Automatic"
                  maxLength={300}
                  onChange={(e) => set({ done: e.target.value })}
                />
              </label>
            </>
          ) : null}
          <div>
            <span className={label}>Colour</span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Button colour">
              {notionColors
                .filter((x) => x !== "default")
                .map((col) => {
                  const current = c.color ?? (action === "delete" ? "red" : "blue");
                  return (
                    <button
                      key={col}
                      type="button"
                      aria-label={col[0]!.toUpperCase() + col.slice(1)}
                      aria-pressed={current === col}
                      onClick={() => set({ color: col })}
                      className={cn(
                        "easel-hover h-5 w-5 rounded-full hover:opacity-85",
                        current === col &&
                          "ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[color:var(--bg-primary)]",
                      )}
                      style={{ background: `var(--color-text-${col})` }}
                    />
                  );
                })}
            </div>
          </div>
        </>
      ) : null}
      <Button variant="danger" size="sm" className="mt-auto self-start" onClick={onRemove}>
        <Trash2 size={14} aria-hidden /> Remove element
      </Button>
    </aside>
  );
}

/** Settings of the page itself, shown while editing with no element picked. */
export function PageSettings({
  layout,
  onChange,
  onClose,
}: {
  layout: InterfaceLayout;
  onChange: (patch: Partial<InterfaceLayout>) => void;
  onClose: () => void;
}) {
  const { bundle } = useBase();
  return (
    <aside className="easel-peek easel-scroll flex w-[300px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-[var(--border)] p-4 max-md:hidden">
      <div className="flex items-center">
        <span className="text-[14px] font-medium">Page</span>
        <Tooltip label="Close settings">
          <Button
            size="iconSm"
            variant="subtle"
            className="ml-auto"
            aria-label="Close settings"
            onClick={onClose}
          >
            <X size={14} aria-hidden />
          </Button>
        </Tooltip>
      </div>
      <label>
        <span className={label}>This page shows</span>
        <Select
          value={layout.recordTableId ?? "__none"}
          onValueChange={(v) => onChange({ recordTableId: v === "__none" ? null : v })}
          options={[
            { value: "__none", label: "The same thing to everyone" },
            ...bundle.tables.map((t) => ({ value: t.id, label: `One record of ${t.name}` })),
          ]}
          className={box}
        />
        <span className={note}>
          {layout.recordTableId
            ? "A record page opens from a list, for the record that was clicked. Its details and buttons work on that record. It is not listed in the app’s navigation."
            : "Pick a table to turn this into a record page that lists open."}
        </span>
      </label>
      {!layout.recordTableId ? (
        <label className={switchRow}>
          Show in the app’s navigation
          <Switch checked={!layout.hidden} onCheckedChange={(v) => onChange({ hidden: !v })} />
        </label>
      ) : null}
      <p className="text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
        Click an element to change it, drag to move it, and pull its corner to resize.
      </p>
    </aside>
  );
}
