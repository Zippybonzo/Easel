"use client";

import { cn } from "@/lib/cn";
import { notionColors } from "@/lib/colors";
import { apiGet } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { EmptyState } from "@/ui/empty-state";
import { Icon } from "@/ui/icon";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Copy,
  ExternalLink,
  Filter,
  Plus,
  Table2,
  Trash2,
  X,
} from "@/ui/icons";
import { Checkbox, Input, Switch, Textarea } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { RevealOnReady } from "@/ui/reveal";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useEffect, useMemo, useRef, useState } from "react";
import { countConditions } from "../../filter-eval";
import {
  FORM_FIELD_TYPES,
  type FormConfig,
  type FormDTO,
  toPublicForm,
  validateAnswers,
} from "../../forms";
import type { BaseField } from "../../types";
import { baseDelete, basePatch, basePost } from "../api";
import { useBase } from "../context";
import { FilterEditor } from "../filter-editor";
import { FIELD_META } from "../meta";
import { FormRenderer } from "./form-renderer";

const label = "mb-1 block text-[12px] font-medium text-[var(--text-secondary)]";
const sectionLabel = "mb-2 mt-6 text-[12px] font-medium text-[var(--text-tertiary)]";
const switchRow = "flex min-h-8 cursor-pointer items-center justify-between gap-3 text-[14px]";
const checkRow = "flex cursor-pointer items-center gap-2";

export function FormsTab({
  selected,
  onSelect,
}: { selected: string | null; onSelect: (id: string | null) => void }) {
  const { baseId, bundle, canManage, dataVersion } = useBase();
  const { toast } = useToast();
  const [forms, setForms] = useState<FormDTO[] | null>(null);
  useEffect(() => {
    apiGet<{ forms: FormDTO[] }>(`/api/bases/${baseId}/forms`)
      .then((r) => setForms(r.forms))
      .catch((e: Error) => {
        setForms([]);
        toast(e.message || "Could not load this base’s forms", { tone: "error" });
      });
  }, [baseId, dataVersion, toast]);
  const current =
    forms?.find((f) => f.id === selected) ?? (forms && !selected ? forms[0] : undefined);
  const listOnPhone = !selected && !!forms?.length;
  const create = async (tableId: string) => {
    try {
      const res = await basePost<{ form: FormDTO }>(`/api/bases/${baseId}/forms`, { tableId });
      setForms((f) => [...(f ?? []), res.form]);
      onSelect(res.form.id);
    } catch (e) {
      toast((e as Error).message || "Could not create the form", { tone: "error" });
    }
  };
  return (
    <div className="flex min-h-0 flex-1">
      <nav
        // On a phone the list and the open item take turns: the list until something is
        // chosen, then the item with a way back.
        className={cn(
          "flex w-full shrink-0 flex-col border-[var(--border)] bg-[var(--bg-sidebar)] md:w-[240px] md:border-r",
          !listOnPhone && "max-md:hidden",
        )}
        aria-label="Forms"
      >
        <div className="flex h-11 shrink-0 items-center justify-between pl-4 pr-2">
          <span className="text-[12px] font-medium text-[var(--text-tertiary)]">Forms</span>
          {canManage ? (
            <Menu modal={false}>
              <Tooltip label="New form">
                <MenuTrigger asChild>
                  <Button
                    size="iconSm"
                    variant="subtle"
                    aria-label="New form"
                    className="data-[state=open]:bg-[var(--bg-hover)]"
                  >
                    <Plus size={14} />
                  </Button>
                </MenuTrigger>
              </Tooltip>
              <MenuContent align="end">
                <MenuLabel>New form for</MenuLabel>
                {bundle.tables.map((t) => (
                  <MenuItem
                    key={t.id}
                    icon={<Table2 size={15} />}
                    onSelect={() => void create(t.id)}
                  >
                    {t.name}
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>
          ) : null}
        </div>
        <div className="easel-scroll flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-2 pb-2">
          {forms === null
            ? [0, 1].map((i) => (
                <Skeleton key={i} className="h-[30px] w-full shrink-0" radius={8} />
              ))
            : forms.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-current={current?.id === f.id ? "true" : undefined}
                  onClick={() => onSelect(f.id)}
                  className={cn(
                    "easel-hover flex h-[30px] w-full shrink-0 items-center gap-2 rounded-[8px] px-2 text-left text-[14px]",
                    current?.id === f.id
                      ? "bg-[var(--bg-active)] font-medium"
                      : "hover:bg-[var(--bg-hover)]",
                  )}
                >
                  <ClipboardList
                    size={15}
                    aria-hidden
                    className="shrink-0 text-[var(--text-secondary)]"
                  />
                  <span className="min-w-0 flex-1 truncate">{f.name || "Untitled form"}</span>
                  {!f.config.accepting ? (
                    <span className="shrink-0 text-[11px] font-normal text-[var(--text-tertiary)]">
                      Closed
                    </span>
                  ) : null}
                </button>
              ))}
        </div>
      </nav>
      <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", listOnPhone && "max-md:hidden")}>
        {selected ? (
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="easel-hover flex h-10 w-full shrink-0 items-center gap-1 border-b border-[var(--border)] px-2 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] md:hidden"
          >
            <ChevronLeft size={16} aria-hidden /> Forms
          </button>
        ) : null}
        <RevealOnReady
          ready={forms !== null}
          skeleton={
            <div className="p-8">
              <Skeleton className="mb-4 h-8 w-1/3" />
              <Skeleton className="h-[300px] w-full" radius={12} />
            </div>
          }
          // The reveal wrapper's grid row would otherwise grow with the builder, leaving its
          // two panes nothing to scroll within.
          className="min-h-0 flex-1 grid-rows-[minmax(0,1fr)] [&>.easel-reveal-content]:h-full [&>.easel-reveal-content]:min-h-0"
        >
          {current ? (
            <FormBuilder
              key={current.id}
              form={current}
              onChange={(f) => setForms((list) => (list ?? []).map((x) => (x.id === f.id ? f : x)))}
              onDelete={() => {
                setForms((list) => (list ?? []).filter((x) => x.id !== current.id));
                onSelect(null);
              }}
            />
          ) : forms ? (
            <EmptyState
              icon={<ClipboardList size={16} />}
              title="No forms yet"
              description="A form collects records from anyone with the link, straight into a table."
              action={
                canManage && bundle.tables[0] ? (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => void create(bundle.tables[0]!.id)}
                  >
                    <Plus size={14} aria-hidden /> New form
                  </Button>
                ) : null
              }
            />
          ) : (
            <div className="h-full" />
          )}
        </RevealOnReady>
      </div>
    </div>
  );
}

function FormBuilder({
  form,
  onChange,
  onDelete,
}: { form: FormDTO; onChange: (f: FormDTO) => void; onDelete: () => void }) {
  const { baseId, fieldsOf, table, canManage } = useBase();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [config, setConfig] = useState<FormConfig>(form.config);
  const [name, setName] = useState(form.name);
  /** The question whose settings are open; the rest show as one-line rows. */
  const [openQ, setOpenQ] = useState<string | null>(null);
  const fields = fieldsOf(form.tableId);
  const eligible = fields.filter((f) => FORM_FIELD_TYPES.has(f.type));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const url =
    typeof window === "undefined" ? form.url : `${window.location.origin}/bf/${form.token}`;

  const update = (next: FormConfig, nextName = name) => {
    setConfig(next);
    if (!canManage) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      basePatch<{ form: FormDTO }>(`/api/bases/${baseId}/forms/${form.id}`, {
        name: nextName,
        config: next,
      })
        .then((r) => onChange(r.form))
        .catch((e: Error) => toast(e.message || "Could not save the form", { tone: "error" }));
    }, 500);
  };
  const preview = useMemo(() => toPublicForm(config, fields), [config, fields]);
  const used = new Set(config.fields.map((q) => q.fieldId));
  const setQ = (i: number, patch: Partial<FormConfig["fields"][number]>) =>
    update({ ...config, fields: config.fields.map((q, j) => (j === i ? { ...q, ...patch } : q)) });
  const moveQ = (i: number, d: -1 | 1) => {
    const list = config.fields.slice();
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j]!, list[i]!];
    update({ ...config, fields: list });
  };

  return (
    <div className="flex h-full min-h-0">
      <div className="easel-scroll w-full min-w-0 shrink-0 overflow-y-auto border-[var(--border)] p-4 min-[1180px]:w-[420px] min-[1180px]:border-r">
        <div className="mb-4 flex items-center gap-1">
          <Input
            value={name}
            disabled={!canManage}
            onChange={(e) => {
              setName(e.target.value);
              update(config, e.target.value);
            }}
            maxLength={120}
            placeholder="Untitled form"
            className="h-8 font-medium"
            aria-label="Form name"
          />
          {canManage ? (
            <Tooltip label="Delete form">
              <Button
                size="icon"
                variant="subtle"
                className="h-8 w-8 hover:text-[var(--danger)]"
                aria-label="Delete form"
                onClick={async () => {
                  if (
                    !(await confirm({
                      title: `Delete “${name || "Untitled form"}”?`,
                      description:
                        "Its link stops working. Records it already collected stay in the table.",
                      confirmLabel: "Delete form",
                    }))
                  )
                    return;
                  try {
                    await baseDelete(`/api/bases/${baseId}/forms/${form.id}`);
                    onDelete();
                  } catch (e) {
                    toast((e as Error).message || "Could not delete the form", { tone: "error" });
                  }
                }}
              >
                <Trash2 size={16} />
              </Button>
            </Tooltip>
          ) : null}
        </div>
        <div className="mb-4 rounded-[8px] bg-[var(--bg-hover)] p-3">
          <div className="mb-2 flex items-center justify-between gap-3">
            <span className="text-[14px] font-medium">Share</span>
            <label className="flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-secondary)]">
              Accepting responses
              <Switch
                checked={config.accepting}
                disabled={!canManage}
                onCheckedChange={(v) => update({ ...config, accepting: v })}
              />
            </label>
          </div>
          <div className="flex gap-1">
            <Input
              readOnly
              value={url}
              aria-label="Form link"
              className="h-7 bg-[var(--bg-primary)] text-[13px]"
              onFocus={(e) => e.currentTarget.select()}
            />
            <Tooltip label="Copy link">
              <Button
                size="icon"
                variant="subtle"
                aria-label="Copy link"
                onClick={() =>
                  navigator.clipboard.writeText(url).then(
                    () => toast("Link copied"),
                    () => toast("Could not copy the link", { tone: "error" }),
                  )
                }
              >
                <Copy size={15} />
              </Button>
            </Tooltip>
            <Tooltip label="Open form in a new tab">
              <Button size="icon" variant="subtle" aria-label="Open form in a new tab" asChild>
                <a href={url} target="_blank" rel="noreferrer noopener">
                  <ExternalLink size={15} />
                </a>
              </Button>
            </Tooltip>
          </div>
          <p className="mt-2 text-[12px] leading-4 text-[var(--text-secondary)]">
            Responses become records in “{table(form.tableId)?.name ?? "a deleted table"}”.
          </p>
        </div>
        <div className="flex flex-col gap-3">
          <label>
            <span className={label}>Title</span>
            <Input
              value={config.title}
              disabled={!canManage}
              onChange={(e) => update({ ...config, title: e.target.value })}
            />
          </label>
          <label>
            <span className={label}>Description</span>
            <Textarea
              rows={2}
              value={config.description ?? ""}
              disabled={!canManage}
              onChange={(e) => update({ ...config, description: e.target.value })}
            />
          </label>
          <div>
            <span className={label}>Cover colour</span>
            <div className="flex flex-wrap gap-1.5">
              {["none", ...notionColors.filter((c) => c !== "default")].map((c) => (
                <button
                  key={c}
                  type="button"
                  disabled={!canManage}
                  aria-label={c === "none" ? "No cover" : `${c[0]?.toUpperCase()}${c.slice(1)}`}
                  title={c === "none" ? "No cover" : `${c[0]?.toUpperCase()}${c.slice(1)}`}
                  aria-pressed={(config.cover ?? "none") === c}
                  onClick={() => update({ ...config, cover: c === "none" ? null : c })}
                  className={cn(
                    "easel-press h-6 w-6 shrink-0 rounded-full border border-[var(--border-strong)] disabled:cursor-default",
                    (config.cover ?? "none") === c &&
                      "ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--bg-primary)]",
                  )}
                  style={{
                    background: c === "none" ? "var(--bg-primary)" : `var(--color-bg-${c})`,
                  }}
                />
              ))}
            </div>
          </div>
        </div>
        <h3 className={sectionLabel}>Questions</h3>
        {config.fields.length ? null : (
          <p className="text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
            No questions yet. Add one for each field you want people to fill in.
          </p>
        )}
        <div className="flex flex-col gap-2">
          {config.fields.map((q, i) => {
            const field = fields.find((f) => f.id === q.fieldId);
            if (!field) return null;
            const earlier = config.fields
              .slice(0, i)
              .map((x) => fields.find((f) => f.id === x.fieldId))
              .filter((f): f is NonNullable<typeof f> => !!f);
            const open = openQ === q.fieldId;
            return (
              <div key={q.fieldId} className="rounded-[8px] border border-[var(--border)]">
                {/* Closed, a question is one row: a long form stays a list you can scan and
                    reorder, and the one being worked on opens in place. */}
                <div className="flex items-center gap-0.5 p-1">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenQ(open ? null : q.fieldId)}
                    className="easel-hover flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-[8px] px-1.5 text-left text-[14px] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
                  >
                    <ChevronRight
                      size={14}
                      aria-hidden
                      data-open={open}
                      className="easel-chevron shrink-0 text-[var(--text-tertiary)]"
                    />
                    <span className="flex shrink-0" title={FIELD_META[field.type].label}>
                      <Icon
                        name={FIELD_META[field.type].icon}
                        size={14}
                        className="text-[var(--text-tertiary)]"
                      />
                    </span>
                    <span className="min-w-0 truncate">{q.label || field.name}</span>
                    {q.required ? (
                      <span className="shrink-0 text-[var(--danger)]" title="Required">
                        *<span className="sr-only"> required</span>
                      </span>
                    ) : null}
                    {q.showIf ? (
                      <Filter
                        size={14}
                        aria-label="Shown conditionally"
                        className="shrink-0 text-[var(--accent)]"
                      />
                    ) : null}
                  </button>
                  <Button
                    size="iconSm"
                    variant="subtle"
                    aria-label={`Move “${q.label || field.name}” up`}
                    title="Move up"
                    disabled={!canManage || i === 0}
                    onClick={() => moveQ(i, -1)}
                  >
                    <ArrowUp size={14} />
                  </Button>
                  <Button
                    size="iconSm"
                    variant="subtle"
                    aria-label={`Move “${q.label || field.name}” down`}
                    title="Move down"
                    disabled={!canManage || i === config.fields.length - 1}
                    onClick={() => moveQ(i, 1)}
                  >
                    <ArrowDown size={14} />
                  </Button>
                  <Button
                    size="iconSm"
                    variant="subtle"
                    aria-label={`Remove “${q.label || field.name}”`}
                    title="Remove question"
                    disabled={!canManage}
                    onClick={() =>
                      update({ ...config, fields: config.fields.filter((_, j) => j !== i) })
                    }
                  >
                    <X size={14} />
                  </Button>
                </div>
                {open ? (
                  <div className="border-t border-[var(--border)] p-2">
                    <Input
                      value={q.label ?? ""}
                      placeholder={field.name}
                      disabled={!canManage}
                      onChange={(e) => setQ(i, { label: e.target.value })}
                      className="h-7"
                      aria-label="Question label"
                    />
                    <Input
                      value={q.help ?? ""}
                      placeholder="Help text (optional)"
                      aria-label="Help text"
                      disabled={!canManage}
                      onChange={(e) => setQ(i, { help: e.target.value })}
                      className="mt-1.5 h-7 text-[13px]"
                    />
                    <DefaultValueInput
                      field={field}
                      value={q.defaultValue}
                      disabled={!canManage}
                      onChange={(defaultValue) => setQ(i, { defaultValue })}
                    />
                    <div className="mt-1.5 flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                      <label className={checkRow}>
                        <Checkbox
                          checked={!!q.required}
                          disabled={!canManage}
                          onCheckedChange={(v) => setQ(i, { required: v })}
                        />
                        Required
                      </label>
                      {earlier.length ? (
                        <Popover>
                          <PopoverTrigger asChild>
                            <button
                              type="button"
                              disabled={!canManage}
                              className={cn(
                                "easel-hover flex h-6 items-center gap-1.5 rounded-[8px] px-1.5 hover:bg-[var(--bg-hover)] disabled:pointer-events-none disabled:opacity-40 data-[state=open]:bg-[var(--bg-hover)]",
                                q.showIf ? "text-[var(--accent)]" : "text-[var(--text-secondary)]",
                              )}
                            >
                              <Filter size={14} aria-hidden className="shrink-0" />
                              {q.showIf
                                ? `Shown when ${countConditions(q.showIf)} condition${countConditions(q.showIf) === 1 ? "" : "s"} match`
                                : "Always shown"}
                            </button>
                          </PopoverTrigger>
                          <PopoverContent className="p-0">
                            <FilterEditor
                              fields={earlier}
                              value={q.showIf ?? null}
                              empty="Show this question only when earlier answers match"
                              onChange={(f) => setQ(i, { showIf: f })}
                            />
                          </PopoverContent>
                        </Popover>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
        {canManage && eligible.some((f) => !used.has(f.id)) ? (
          <Menu modal={false}>
            <MenuTrigger asChild>
              <Button
                size="sm"
                variant="subtle"
                className="mt-2 data-[state=open]:bg-[var(--bg-hover)]"
              >
                <Plus size={14} aria-hidden /> Add a question
              </Button>
            </MenuTrigger>
            <MenuContent>
              {eligible
                .filter((f) => !used.has(f.id))
                .map((f) => (
                  <MenuItem
                    key={f.id}
                    icon={<Icon name={FIELD_META[f.type].icon} size={15} />}
                    onSelect={() => {
                      update({
                        ...config,
                        fields: [...config.fields, { fieldId: f.id, required: false }],
                      });
                      setOpenQ(f.id);
                    }}
                  >
                    {f.name}
                  </MenuItem>
                ))}
            </MenuContent>
          </Menu>
        ) : null}
        <h3 className={sectionLabel}>After submitting</h3>
        <div className="flex flex-col gap-3">
          <label>
            <span className={label}>Submit button</span>
            <Input
              value={config.submitLabel ?? "Submit"}
              disabled={!canManage}
              onChange={(e) => update({ ...config, submitLabel: e.target.value })}
            />
          </label>
          <label>
            <span className={label}>Thank-you message</span>
            <Textarea
              rows={2}
              value={config.thankYou ?? ""}
              disabled={!canManage}
              onChange={(e) => update({ ...config, thankYou: e.target.value })}
            />
          </label>
          <label>
            <span className={label}>Redirect to (optional)</span>
            <Input
              value={config.redirectUrl ?? ""}
              placeholder="https://"
              type="url"
              inputMode="url"
              disabled={!canManage}
              onChange={(e) => update({ ...config, redirectUrl: e.target.value || null })}
            />
          </label>
          <label className={switchRow}>
            Allow prefilling from the link
            <Switch
              checked={config.allowPrefill}
              disabled={!canManage}
              onCheckedChange={(v) => update({ ...config, allowPrefill: v })}
            />
          </label>
          {config.allowPrefill ? (
            <p className="-mt-2 text-[12px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
              Add{" "}
              <code className="rounded-[3px] bg-[var(--bg-hover)] px-1 py-px font-mono text-[11px]">
                ?prefill_Question=value
              </code>{" "}
              to the link, using a question’s label.
            </p>
          ) : null}
          <label className={switchRow}>
            Only workspace members can respond
            <Switch
              checked={config.requireLogin}
              disabled={!canManage}
              onCheckedChange={(v) => update({ ...config, requireLogin: v })}
            />
          </label>
        </div>
      </div>
      <div className="easel-scroll hidden min-w-0 flex-1 overflow-y-auto bg-[var(--bg-sidebar)] py-6 min-[1180px]:block">
        <p className="mb-3 px-6 text-center text-[12px] text-[var(--text-tertiary)]">
          Preview · Submitting here only checks the answers
        </p>
        <div className="mx-6 overflow-hidden rounded-[12px] bg-[var(--bg-primary)] shadow-[var(--shadow-card)] min-[1400px]:mx-auto min-[1400px]:max-w-[680px]">
          <FormRenderer
            key={JSON.stringify(config.fields.map((q) => q.fieldId))}
            form={preview}
            preview
            onSubmit={async (answers) => {
              const res = validateAnswers(preview, fields, answers);
              return Object.keys(res.errors).length
                ? { ok: false, errors: res.errors }
                : { ok: true, thankYou: preview.thankYou };
            }}
          />
        </div>
      </div>
    </div>
  );
}

const TEXT_DEFAULTS = new Set(["text", "long_text", "email", "url", "phone"]);
const NUMBER_DEFAULTS = new Set(["number", "currency", "percent", "rating"]);

/**
 * The answer a question starts with. Offered for the types whose value is one plain thing to
 * type or pick; a prefill link still wins over it.
 */
function DefaultValueInput({
  field,
  value,
  disabled,
  onChange,
}: {
  field: BaseField;
  value: unknown;
  disabled: boolean;
  onChange: (value: unknown) => void;
}) {
  const className = "mt-1.5 h-7 text-[13px]";
  if (TEXT_DEFAULTS.has(field.type))
    return (
      <Input
        value={typeof value === "string" ? value : ""}
        placeholder="Default answer (optional)"
        aria-label="Default answer"
        disabled={disabled}
        onChange={(e) => onChange(e.target.value || null)}
        className={className}
      />
    );
  if (NUMBER_DEFAULTS.has(field.type))
    return (
      <Input
        type="number"
        value={typeof value === "number" ? String(value) : ""}
        placeholder="Default answer (optional)"
        disabled={disabled}
        onChange={(e) => {
          const n = e.target.value === "" ? null : Number(e.target.value);
          onChange(n !== null && Number.isFinite(n) ? n : null);
        }}
        className={className}
      />
    );
  if (field.type === "date")
    return (
      <Input
        type="date"
        aria-label="Default answer"
        value={typeof value === "string" ? value.slice(0, 10) : ""}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value || null)}
        className={className}
      />
    );
  if (field.type === "single_select")
    return (
      <select
        aria-label="Default answer"
        value={typeof value === "string" ? value : ""}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value || null)}
        className="mt-1.5 h-7 w-full rounded-[8px] bg-[var(--bg-input)] px-2 text-[13px] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border)] outline-none transition-shadow focus:shadow-[var(--shadow-focus)] disabled:cursor-not-allowed disabled:opacity-50"
      >
        <option value="">No default answer</option>
        {(field.config.options ?? []).map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    );
  if (field.type === "checkbox")
    return (
      <label className="mt-1.5 flex min-h-6 cursor-pointer items-center gap-2 text-[13px]">
        <Checkbox
          checked={value === true}
          disabled={disabled}
          onCheckedChange={(v) => onChange(v ? true : null)}
        />
        Ticked by default
      </label>
    );
  return null;
}
