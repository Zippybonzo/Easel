"use client";

import { cn } from "@/lib/cn";
import { notionColors } from "@/lib/colors";
import { apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Icon } from "@/ui/icon";
import { ChevronDown, GripVertical, Plus, X } from "@/ui/icons";
import { Input, Select, Switch, Textarea } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { useEffect, useMemo, useState } from "react";
import type { AutomationDTO } from "../automations";
import { ROLLUP_FNS, STORED_TYPES } from "../types";
import type { BaseField, FieldConfig, FieldType, SelectOption } from "../types";
import { useBase } from "./context";
import { FIELD_GROUPS, FIELD_META } from "./meta";

const label = "mb-1 block text-[12px] font-medium text-[var(--text-secondary)]";
const ROLLUP_LABELS: Record<string, string> = {
  sum: "Sum",
  avg: "Average",
  min: "Minimum",
  max: "Maximum",
  count: "Count all",
  count_values: "Count values",
  count_unique: "Count unique",
  concat: "Join as text",
};

export function TypePicker({
  value,
  onChange,
  disabled,
}: { value: FieldType; onChange: (t: FieldType) => void; disabled?: (t: FieldType) => boolean }) {
  return (
    <Menu modal={false}>
      <MenuTrigger asChild>
        <button
          type="button"
          className="easel-hover flex h-8 w-full items-center gap-2 rounded-[8px] px-2 text-[14px] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)]"
        >
          <Icon name={FIELD_META[value].icon} size={15} className="text-[var(--text-secondary)]" />
          <span className="flex-1 text-left">{FIELD_META[value].label}</span>
          <ChevronDown size={14} className="text-[var(--text-tertiary)]" />
        </button>
      </MenuTrigger>
      <MenuContent className="max-h-[420px] w-[280px]">
        {FIELD_GROUPS.map((g, i) => (
          <div key={g.label}>
            {i ? <MenuSeparator /> : null}
            <MenuLabel>{g.label}</MenuLabel>
            {g.types.map((t) => (
              <MenuItem
                key={t}
                disabled={disabled?.(t)}
                icon={<Icon name={FIELD_META[t].icon} size={15} />}
                description={FIELD_META[t].hint}
                onSelect={() => onChange(t)}
              >
                {FIELD_META[t].label}
              </MenuItem>
            ))}
          </div>
        ))}
      </MenuContent>
    </Menu>
  );
}

function OptionsEditor({
  options,
  onChange,
}: { options: SelectOption[]; onChange: (o: SelectOption[]) => void }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const name = draft.trim();
    if (!name || options.some((o) => o.name.toLowerCase() === name.toLowerCase())) return;
    const colors = notionColors.filter((c) => c !== "default");
    onChange([
      ...options,
      {
        id: `new${Date.now().toString(36)}${options.length}`,
        name,
        color: colors[options.length % colors.length]!,
      },
    ]);
    setDraft("");
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= options.length) return;
    const next = options.slice();
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    onChange(next);
  };
  return (
    <div>
      <span className={label}>Options</span>
      <div className="easel-scroll flex max-h-[200px] flex-col gap-0.5 overflow-y-auto">
        {options.map((o, i) => (
          <div
            key={o.id}
            className="group flex items-center gap-1.5 rounded-[8px] px-1 py-0.5 hover:bg-[var(--bg-hover)]"
          >
            <span className="flex flex-col">
              <button
                type="button"
                aria-label="Move up"
                className="h-2 text-[var(--text-quaternary)] hover:text-[var(--text-secondary)]"
                onClick={() => move(i, i - 1)}
              >
                <GripVertical size={12} />
              </button>
            </span>
            <Menu modal={false}>
              <MenuTrigger asChild>
                <button type="button" aria-label={`Colour of ${o.name}`} className="shrink-0">
                  <Chip color={o.color}>{o.name}</Chip>
                </button>
              </MenuTrigger>
              <MenuContent>
                {notionColors.map((c) => (
                  <MenuItem
                    key={c}
                    onSelect={() =>
                      onChange(options.map((x) => (x.id === o.id ? { ...x, color: c } : x)))
                    }
                  >
                    <Chip color={c}>{c}</Chip>
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>
            <input
              value={o.name}
              onChange={(e) =>
                onChange(options.map((x) => (x.id === o.id ? { ...x, name: e.target.value } : x)))
              }
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
              aria-label="Option name"
            />
            <button
              type="button"
              aria-label={`Remove ${o.name}`}
              className="rounded-[6px] p-0.5 text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-active)] group-hover:opacity-100"
              onClick={() => onChange(options.filter((x) => x.id !== o.id))}
            >
              <X size={12} />
            </button>
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1">
        <Input
          value={draft}
          placeholder="Add an option"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button size="icon" variant="subtle" aria-label="Add option" onClick={add}>
          <Plus size={15} />
        </Button>
      </div>
    </div>
  );
}

function ConfigFields({
  tableId,
  type,
  config,
  setConfig,
  fieldId,
}: {
  tableId: string;
  type: FieldType;
  config: FieldConfig;
  setConfig: (c: FieldConfig) => void;
  fieldId: string | null;
}) {
  const { bundle, fieldsOf, baseId } = useBase();
  const [automations, setAutomations] = useState<AutomationDTO[] | null>(null);
  useEffect(() => {
    if (type !== "button") return;
    apiGet<{ automations: AutomationDTO[] }>(`/api/bases/${baseId}/automations`)
      .then((r) => setAutomations(r.automations))
      .catch(() => setAutomations([]));
  }, [type, baseId]);
  const links = fieldsOf(tableId).filter((f) => f.type === "link" && f.id !== fieldId);
  const link = links.find((f) => f.id === config.linkFieldId);
  const targetFields = link?.config.tableId
    ? fieldsOf(link.config.tableId).filter((f) => f.type !== "button")
    : [];
  switch (type) {
    case "number":
    case "currency":
    case "percent":
      return (
        <div className="flex gap-2">
          <label className="flex-1">
            <span className={label}>Decimal places</span>
            <Select
              value={String(config.precision ?? (type === "currency" ? 2 : "auto"))}
              onValueChange={(v) =>
                setConfig({ ...config, precision: v === "auto" ? undefined : Number(v) })
              }
              options={[
                { value: "auto", label: "Automatic" },
                ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
                  value: String(n),
                  label: n ? `1.${"0".repeat(n)}` : "1",
                })),
              ]}
              className="w-full shadow-[inset_0_0_0_1px_var(--border)]"
            />
          </label>
          {type === "currency" ? (
            <label className="w-24">
              <span className={label}>Symbol</span>
              <Input
                value={config.symbol ?? "$"}
                maxLength={5}
                onChange={(e) => setConfig({ ...config, symbol: e.target.value })}
              />
            </label>
          ) : null}
        </div>
      );
    case "rating":
      return (
        <label>
          <span className={label}>Maximum</span>
          <Select
            value={String(config.max ?? 5)}
            onValueChange={(v) => setConfig({ ...config, max: Number(v) })}
            options={[3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({
              value: String(n),
              label: `${n} stars`,
            }))}
            className="w-full shadow-[inset_0_0_0_1px_var(--border)]"
          />
        </label>
      );
    case "date":
    case "created_time":
    case "modified_time":
      return (
        <div className="flex flex-col gap-2">
          <label>
            <span className={label}>Format</span>
            <Select
              value={config.dateFormat ?? "local"}
              onValueChange={(v) =>
                setConfig({ ...config, dateFormat: v as FieldConfig["dateFormat"] })
              }
              options={[
                { value: "local", label: "Friendly (Jan 31, 2026)" },
                { value: "us", label: "US (1/31/2026)" },
                { value: "eu", label: "European (31/01/2026)" },
                { value: "iso", label: "ISO (2026-01-31)" },
              ]}
              className="w-full shadow-[inset_0_0_0_1px_var(--border)]"
            />
          </label>
          <label className="flex items-center justify-between text-[14px]">
            Include a time
            <Switch
              checked={type === "date" ? !!config.includeTime : config.includeTime !== false}
              onCheckedChange={(v) => setConfig({ ...config, includeTime: v })}
            />
          </label>
        </div>
      );
    case "single_select":
    case "multi_select":
      return (
        <OptionsEditor
          options={config.options ?? []}
          onChange={(options) => setConfig({ ...config, options })}
        />
      );
    case "user":
      return (
        <label className="flex items-center justify-between text-[14px]">
          Allow several people
          <Switch
            checked={!!config.multiple}
            onCheckedChange={(v) => setConfig({ ...config, multiple: v })}
          />
        </label>
      );
    case "link":
      return (
        <label>
          <span className={label}>Link to</span>
          <Select
            value={config.tableId ?? ""}
            placeholder="Pick a table"
            onValueChange={(v) => setConfig({ ...config, tableId: v })}
            options={bundle.tables.map((t) => ({
              value: t.id,
              label: t.id === tableId ? `${t.name} (this table)` : t.name,
            }))}
            className="w-full shadow-[inset_0_0_0_1px_var(--border)]"
          />
          {fieldId ? null : (
            <p className="mt-1.5 text-[12px] text-[var(--text-tertiary)]">
              A matching field is added to the other table so links show both ways.
            </p>
          )}
        </label>
      );
    case "lookup":
    case "rollup":
    case "count":
      if (!links.length)
        return (
          <p className="text-[13px] text-[var(--text-secondary)]">
            Add a “Link to another record” field to this table first.
          </p>
        );
      return (
        <div className="flex flex-col gap-2">
          <label>
            <span className={label}>Linked field</span>
            <Select
              value={config.linkFieldId ?? ""}
              placeholder="Pick a link field"
              onValueChange={(v) => setConfig({ ...config, linkFieldId: v, fieldId: undefined })}
              options={links.map((f) => ({ value: f.id, label: f.name }))}
              className="w-full shadow-[inset_0_0_0_1px_var(--border)]"
            />
          </label>
          {type !== "count" && link ? (
            <label>
              <span className={label}>
                Field in {bundle.tables.find((t) => t.id === link.config.tableId)?.name}
              </span>
              <Select
                value={config.fieldId ?? ""}
                placeholder="Pick a field"
                onValueChange={(v) => setConfig({ ...config, fieldId: v })}
                options={targetFields.map((f) => ({
                  value: f.id,
                  label: f.name,
                  icon: <Icon name={FIELD_META[f.type].icon} size={14} />,
                }))}
                className="w-full shadow-[inset_0_0_0_1px_var(--border)]"
              />
            </label>
          ) : null}
          {type === "rollup" ? (
            <label>
              <span className={label}>Summary</span>
              <Select
                value={config.fn ?? "sum"}
                onValueChange={(v) => setConfig({ ...config, fn: v as FieldConfig["fn"] })}
                options={ROLLUP_FNS.map((fn) => ({ value: fn, label: ROLLUP_LABELS[fn]! }))}
                className="w-full shadow-[inset_0_0_0_1px_var(--border)]"
              />
            </label>
          ) : null}
        </div>
      );
    case "formula": {
      const names = fieldsOf(tableId).filter((f) => f.id !== fieldId && f.type !== "button");
      return (
        <div>
          <span className={label}>Formula</span>
          <Textarea
            value={config.expression ?? ""}
            rows={3}
            onChange={(e) => setConfig({ ...config, expression: e.target.value })}
            className="font-mono text-[13px]"
            placeholder={'prop("Price") * prop("Quantity")'}
          />
          <div className="mt-1 flex flex-wrap gap-1">
            {names.slice(0, 20).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() =>
                  setConfig({
                    ...config,
                    expression: `${config.expression ?? ""}prop("${f.name}")`,
                  })
                }
                className="easel-hover rounded-[6px] bg-[var(--bg-hover)] px-1.5 py-0.5 text-[12px] hover:bg-[var(--bg-active)]"
              >
                {f.name}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[12px] text-[var(--text-tertiary)]">
            Uses Easel's formula language. Formulas are computed when records are read, so they
            cannot be sorted or filtered on.
          </p>
        </div>
      );
    }
    case "button":
      return (
        <div className="flex flex-col gap-2">
          <label>
            <span className={label}>Label</span>
            <Input
              value={config.label ?? "Run"}
              maxLength={60}
              onChange={(e) => setConfig({ ...config, label: e.target.value })}
            />
          </label>
          <label>
            <span className={label}>Runs automation</span>
            {automations && !automations.filter((a) => a.trigger.type === "button").length ? (
              <p className="text-[13px] text-[var(--text-secondary)]">
                Create an automation that starts “When a button is pressed” first.
              </p>
            ) : (
              <Select
                value={config.automationId ?? ""}
                placeholder={automations ? "Pick an automation" : "Loading…"}
                onValueChange={(v) => setConfig({ ...config, automationId: v })}
                options={(automations ?? [])
                  .filter((a) => a.trigger.type === "button")
                  .map((a) => ({ value: a.id, label: a.name }))}
                className="w-full shadow-[inset_0_0_0_1px_var(--border)]"
              />
            )}
          </label>
        </div>
      );
    default:
      return null;
  }
}

/** Create a field, or edit an existing one (rename, retype, configure). */
export function FieldEditor({
  tableId,
  field,
  onDone,
}: { tableId: string; field: BaseField | null; onDone: (field?: BaseField) => void }) {
  const { baseId, setSchema, table, bumpData } = useBase();
  const { toast } = useToast();
  const isPrimary = !!field && table(tableId)?.primaryFieldId === field.id;
  const [name, setName] = useState(field?.name ?? "");
  const [type, setType] = useState<FieldType>(field?.type ?? "text");
  const [config, setConfig] = useState<FieldConfig>(field?.config ?? {});
  const [description, setDescription] = useState(field?.config.description ?? "");
  const [busy, setBusy] = useState(false);
  const typeChanged = !!field && type !== field.type;
  const lossy = typeChanged && STORED_TYPES.has(field!.type) && !STORED_TYPES.has(type);
  const disabled = useMemo(
    () => (t: FieldType) =>
      (!!field && (field.type === "link") !== (t === "link") && t !== field.type) ||
      (isPrimary &&
        ![
          "text",
          "long_text",
          "email",
          "url",
          "phone",
          "number",
          "date",
          "autonumber",
          "formula",
          "single_select",
        ].includes(t)),
    [field, isPrimary],
  );
  const save = async () => {
    setBusy(true);
    try {
      const payload = {
        name: name.trim() || FIELD_META[type].label,
        type,
        config: { ...config, description: description || undefined },
      };
      const res = field
        ? await apiPatch<{ field: BaseField; schema: never }>(
            `/api/bases/${baseId}/fields/${field.id}`,
            payload,
          )
        : await apiPost<{ field: BaseField; schema: never }>(
            `/api/bases/${baseId}/tables/${tableId}/fields`,
            payload,
          );
      setSchema(res.schema);
      if (typeChanged || ["lookup", "rollup", "count", "formula", "link"].includes(type))
        bumpData();
      onDone(res.field);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="flex w-[340px] flex-col gap-3 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Input
        autoFocus
        value={name}
        placeholder="Field name"
        onChange={(e) => setName(e.target.value)}
        aria-label="Field name"
      />
      <TypePicker
        value={type}
        disabled={disabled}
        onChange={(t) => {
          setType(t);
          if (t !== type)
            setConfig(
              t === "single_select" || t === "multi_select"
                ? { options: config.options ?? [] }
                : {},
            );
        }}
      />
      <ConfigFields
        tableId={tableId}
        type={type}
        config={config}
        setConfig={setConfig}
        fieldId={field?.id ?? null}
      />
      <label>
        <span className={label}>Description</span>
        <Input
          value={description}
          placeholder="Optional"
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      {typeChanged ? (
        <p
          className={cn(
            "rounded-[8px] px-2 py-1.5 text-[12px]",
            lossy
              ? "bg-[var(--color-bg-red)] text-[var(--color-text-red)]"
              : "bg-[var(--bg-hover)] text-[var(--text-secondary)]",
          )}
        >
          {lossy
            ? "This field's stored values will be removed, because the new type is computed."
            : "Existing values are converted where they can be; values that don't fit are cleared."}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button variant="subtle" size="sm" onClick={() => onDone()}>
          Cancel
        </Button>
        <Button variant="primary" size="sm" type="submit" loading={busy}>
          {field ? "Save" : "Create field"}
        </Button>
      </div>
    </form>
  );
}
