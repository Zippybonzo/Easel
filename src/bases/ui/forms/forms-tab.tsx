"use client";

import { cn } from "@/lib/cn";
import { notionColors } from "@/lib/colors";
import { apiGet } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { Icon } from "@/ui/icon";
import {
  ArrowDown,
  ArrowUp,
  ClipboardList,
  Copy,
  ExternalLink,
  Filter,
  Plus,
  Trash2,
  X,
} from "@/ui/icons";
import { Checkbox, Input, Switch, Textarea } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { RevealOnReady } from "@/ui/reveal";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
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
      .catch(() => setForms([]));
  }, [baseId, dataVersion]);
  const current =
    forms?.find((f) => f.id === selected) ?? (forms && !selected ? forms[0] : undefined);
  const create = async (tableId: string) => {
    try {
      const res = await basePost<{ form: FormDTO }>(`/api/bases/${baseId}/forms`, { tableId });
      setForms((f) => [...(f ?? []), res.form]);
      onSelect(res.form.id);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };
  return (
    <div className="flex min-h-0 flex-1">
      <nav
        className="flex w-[240px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--bg-sidebar)]"
        aria-label="Forms"
      >
        <div className="flex h-11 items-center justify-between px-3">
          <span className="text-[12px] font-medium text-[var(--text-tertiary)]">Forms</span>
          {canManage ? (
            <Menu modal={false}>
              <MenuTrigger asChild>
                <Button size="iconSm" variant="subtle" aria-label="New form">
                  <Plus size={15} />
                </Button>
              </MenuTrigger>
              <MenuContent>
                {bundle.tables.map((t) => (
                  <MenuItem key={t.id} onSelect={() => void create(t.id)}>
                    Form for {t.name}
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>
          ) : null}
        </div>
        <div className="easel-scroll flex-1 overflow-y-auto px-2">
          {forms === null
            ? [0, 1].map((i) => <Skeleton key={i} className="mb-2 h-[30px] w-full" radius={8} />)
            : forms.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => onSelect(f.id)}
                  className={cn(
                    "easel-hover flex h-[30px] w-full items-center gap-2 rounded-[8px] px-2 text-left text-[14px]",
                    current?.id === f.id ? "bg-[var(--bg-active)]" : "hover:bg-[var(--bg-hover)]",
                  )}
                >
                  <ClipboardList size={15} className="shrink-0 text-[var(--text-secondary)]" />
                  <span className="truncate">{f.name}</span>
                  {!f.config.accepting ? (
                    <span className="ml-auto text-[11px] text-[var(--text-tertiary)]">Closed</span>
                  ) : null}
                </button>
              ))}
        </div>
      </nav>
      <div className="min-h-0 min-w-0 flex-1">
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
          className="h-full min-h-0 grid-rows-[minmax(0,1fr)] [&>.easel-reveal-content]:h-full [&>.easel-reveal-content]:min-h-0"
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
              icon={<ClipboardList size={18} />}
              title="No forms yet"
              description="A form collects records from anyone with the link, straight into a table."
              action={
                canManage && bundle.tables[0] ? (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => void create(bundle.tables[0]!.id)}
                  >
                    <Plus size={14} /> Create a form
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
  const [config, setConfig] = useState<FormConfig>(form.config);
  const [name, setName] = useState(form.name);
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
        .catch((e: Error) => toast(e.message, { tone: "error" }));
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
      <div className="easel-scroll w-[420px] shrink-0 overflow-y-auto border-r border-[var(--border)] p-4">
        <div className="mb-4 flex items-center gap-2">
          <Input
            value={name}
            disabled={!canManage}
            onChange={(e) => {
              setName(e.target.value);
              update(config, e.target.value);
            }}
            className="h-8 font-medium"
            aria-label="Form name"
          />
          {canManage ? (
            <Button
              size="iconSm"
              variant="subtle"
              aria-label="Delete form"
              onClick={async () => {
                try {
                  await baseDelete(`/api/bases/${baseId}/forms/${form.id}`);
                  onDelete();
                } catch (e) {
                  toast((e as Error).message, { tone: "error" });
                }
              }}
            >
              <Trash2 size={14} />
            </Button>
          ) : null}
        </div>
        <div className="mb-4 rounded-[10px] bg-[var(--bg-hover)] p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[13px] font-medium">Share</span>
            <label className="flex items-center gap-2 text-[13px]">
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
              className="h-7 text-[12px]"
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button
              size="iconSm"
              variant="subtle"
              aria-label="Copy link"
              onClick={() => {
                void navigator.clipboard.writeText(url);
                toast("Link copied");
              }}
            >
              <Copy size={14} />
            </Button>
            <Button size="iconSm" variant="subtle" aria-label="Open form" asChild>
              <a href={url} target="_blank" rel="noreferrer">
                <ExternalLink size={14} />
              </a>
            </Button>
          </div>
          <p className="mt-2 text-[12px] text-[var(--text-tertiary)]">
            Responses become records in {table(form.tableId)?.name}.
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
            <div className="flex gap-1.5">
              {["none", ...notionColors.filter((c) => c !== "default")].map((c) => (
                <button
                  key={c}
                  type="button"
                  disabled={!canManage}
                  aria-label={c}
                  onClick={() => update({ ...config, cover: c === "none" ? null : c })}
                  className={cn(
                    "h-6 w-6 rounded-full border border-[var(--border)]",
                    (config.cover ?? "none") === c && "ring-2 ring-[var(--accent)] ring-offset-1",
                  )}
                  style={{
                    background: c === "none" ? "var(--bg-primary)" : `var(--color-bg-${c})`,
                  }}
                />
              ))}
            </div>
          </div>
        </div>
        <h3 className="mb-2 mt-6 text-[13px] font-medium">Questions</h3>
        <div className="flex flex-col gap-2">
          {config.fields.map((q, i) => {
            const field = fields.find((f) => f.id === q.fieldId);
            if (!field) return null;
            const earlier = config.fields
              .slice(0, i)
              .map((x) => fields.find((f) => f.id === x.fieldId))
              .filter((f): f is NonNullable<typeof f> => !!f);
            return (
              <div key={q.fieldId} className="rounded-[10px] border border-[var(--border)] p-2.5">
                <div className="flex items-center gap-1.5">
                  <Icon
                    name={FIELD_META[field.type].icon}
                    size={14}
                    className="text-[var(--text-tertiary)]"
                  />
                  <Input
                    value={q.label ?? ""}
                    placeholder={field.name}
                    disabled={!canManage}
                    onChange={(e) => setQ(i, { label: e.target.value })}
                    className="h-7 flex-1"
                    aria-label="Question label"
                  />
                  <Button
                    size="iconSm"
                    variant="subtle"
                    aria-label="Move up"
                    disabled={!canManage || i === 0}
                    onClick={() => moveQ(i, -1)}
                  >
                    <ArrowUp size={13} />
                  </Button>
                  <Button
                    size="iconSm"
                    variant="subtle"
                    aria-label="Move down"
                    disabled={!canManage || i === config.fields.length - 1}
                    onClick={() => moveQ(i, 1)}
                  >
                    <ArrowDown size={13} />
                  </Button>
                  <Button
                    size="iconSm"
                    variant="subtle"
                    aria-label="Remove question"
                    disabled={!canManage}
                    onClick={() =>
                      update({ ...config, fields: config.fields.filter((_, j) => j !== i) })
                    }
                  >
                    <X size={13} />
                  </Button>
                </div>
                <Input
                  value={q.help ?? ""}
                  placeholder="Help text (optional)"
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
                <div className="mt-1.5 flex items-center gap-3 text-[13px]">
                  <label className="flex items-center gap-1.5">
                    <Checkbox
                      checked={!!q.required}
                      disabled={!canManage}
                      onCheckedChange={(v) => setQ(i, { required: v })}
                    />{" "}
                    Required
                  </label>
                  {earlier.length ? (
                    <Popover>
                      <PopoverTrigger asChild>
                        <button
                          type="button"
                          disabled={!canManage}
                          className={cn(
                            "easel-hover flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 hover:bg-[var(--bg-hover)]",
                            q.showIf ? "text-[var(--accent)]" : "text-[var(--text-secondary)]",
                          )}
                        >
                          <Filter size={13} />{" "}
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
            );
          })}
        </div>
        {canManage && eligible.some((f) => !used.has(f.id)) ? (
          <Menu modal={false}>
            <MenuTrigger asChild>
              <Button size="sm" variant="subtle" className="mt-2">
                <Plus size={14} /> Add question
              </Button>
            </MenuTrigger>
            <MenuContent>
              {eligible
                .filter((f) => !used.has(f.id))
                .map((f) => (
                  <MenuItem
                    key={f.id}
                    icon={<Icon name={FIELD_META[f.type].icon} size={14} />}
                    onSelect={() =>
                      update({
                        ...config,
                        fields: [...config.fields, { fieldId: f.id, required: false }],
                      })
                    }
                  >
                    {f.name}
                  </MenuItem>
                ))}
            </MenuContent>
          </Menu>
        ) : null}
        <h3 className="mb-2 mt-6 text-[13px] font-medium">After submitting</h3>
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
              disabled={!canManage}
              onChange={(e) => update({ ...config, redirectUrl: e.target.value || null })}
            />
          </label>
          <label className="flex items-center justify-between text-[14px]">
            Allow prefilling from the link
            <Switch
              checked={config.allowPrefill}
              disabled={!canManage}
              onCheckedChange={(v) => update({ ...config, allowPrefill: v })}
            />
          </label>
          {config.allowPrefill ? (
            <p className="-mt-2 text-[12px] text-[var(--text-tertiary)]">
              Add <code>?prefill_Question=value</code> to the link, using a question's label.
            </p>
          ) : null}
          <label className="flex items-center justify-between text-[14px]">
            Only workspace members can respond
            <Switch
              checked={config.requireLogin}
              disabled={!canManage}
              onCheckedChange={(v) => update({ ...config, requireLogin: v })}
            />
          </label>
        </div>
      </div>
      <div className="easel-scroll min-w-0 flex-1 overflow-y-auto bg-[var(--bg-sidebar)] py-6">
        <p className="mb-3 text-center text-[12px] text-[var(--text-tertiary)]">
          Preview · submitting here only checks the answers
        </p>
        <div className="mx-6 overflow-hidden rounded-[14px] bg-[var(--bg-primary)] shadow-[var(--shadow-card)] xl:mx-auto xl:max-w-[680px]">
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
        className="mt-1.5 h-7 w-full rounded-[8px] bg-[var(--bg-input)] px-2 text-[13px] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border)] outline-none focus:shadow-[var(--shadow-focus)]"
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
      <label className="mt-1.5 flex items-center gap-1.5 text-[13px]">
        <Checkbox
          checked={value === true}
          disabled={disabled}
          onCheckedChange={(v) => onChange(v ? true : null)}
        />{" "}
        Ticked by default
      </label>
    );
  return null;
}
