"use client";

import { cn } from "@/lib/cn";
import { chipVar, notionColors } from "@/lib/colors";
import { apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Icon } from "@/ui/icon";
import { ChevronDown, ChevronUp, Plus, X } from "@/ui/icons";
import { Input, Select, Switch, Textarea } from "@/ui/inputs";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { useEffect, useMemo, useState } from "react";
import type { AutomationDTO } from "../automations";
import { ROLLUP_FNS, STORED_TYPES } from "../types";
import type { BaseField, FieldConfig, FieldType, SelectOption } from "../types";
import { useBase } from "./context";
import { FIELD_GROUPS, FIELD_META } from "./meta";
import { suggestFieldType } from "./suggest-field";

const label = "mb-1 block text-[12px] font-medium text-[var(--text-secondary)]";
/** A `Select` as tall as the inputs it sits beside, with the chevron at the far end. */
const fieldSelect =
  "h-8 w-full min-w-0 justify-between shadow-[inset_0_0_0_1px_var(--border)] [&>span:first-child]:truncate";
const switchRow = "flex min-h-8 cursor-pointer items-center justify-between gap-3 text-[14px]";
const optionAction =
  "easel-hover easel-hover-reveal flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)]";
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
          aria-label={`Field type: ${FIELD_META[value].label}`}
          className="easel-hover flex h-8 w-full items-center gap-2 rounded-[8px] px-2 text-[14px] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]"
        >
          <Icon
            name={FIELD_META[value].icon}
            size={15}
            className="shrink-0 text-[var(--text-secondary)]"
          />
          <span className="min-w-0 flex-1 truncate text-left">{FIELD_META[value].label}</span>
          <ChevronDown size={14} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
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
      <div className="easel-scroll flex max-h-[200px] flex-col gap-px overflow-y-auto">
        {options.map((o, i) => (
          <div
            key={o.id}
            className="easel-hover group flex h-7 shrink-0 items-center gap-1 rounded-[8px] px-1 hover:bg-[var(--bg-hover)] focus-within:bg-[var(--bg-hover)]"
          >
            {/* A swatch, not a chip: the name is already in the input beside it. */}
            <Menu modal={false}>
              <MenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`Colour of ${o.name || "option"}`}
                  title="Change colour"
                  className="easel-press flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] hover:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-active)]"
                >
                  <span
                    className="h-3.5 w-3.5 rounded-[4px] shadow-[inset_0_0_0_1px_rgba(0,0,0,0.08)]"
                    style={{ background: chipVar(o.color) }}
                  />
                </button>
              </MenuTrigger>
              <MenuContent>
                <MenuLabel>Colour</MenuLabel>
                <MenuRadioGroup
                  value={o.color}
                  onValueChange={(c) =>
                    onChange(options.map((x) => (x.id === o.id ? { ...x, color: c } : x)))
                  }
                >
                  {notionColors.map((c) => (
                    <MenuRadioItem key={c} value={c}>
                      <Chip color={c}>{`${c[0]?.toUpperCase()}${c.slice(1)}`}</Chip>
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuContent>
            </Menu>
            <input
              data-bare
              value={o.name}
              onChange={(e) =>
                onChange(options.map((x) => (x.id === o.id ? { ...x, name: e.target.value } : x)))
              }
              className="h-full min-w-0 flex-1 bg-transparent text-[14px] outline-none"
              aria-label="Option name"
            />
            <button
              type="button"
              aria-label={`Move ${o.name} up`}
              disabled={i === 0}
              className={cn(optionAction, "disabled:pointer-events-none disabled:!opacity-0")}
              onClick={() => move(i, i - 1)}
            >
              <ChevronUp size={14} />
            </button>
            <button
              type="button"
              aria-label={`Move ${o.name} down`}
              disabled={i === options.length - 1}
              className={cn(optionAction, "disabled:pointer-events-none disabled:!opacity-0")}
              onClick={() => move(i, i + 1)}
            >
              <ChevronDown size={14} />
            </button>
            <button
              type="button"
              aria-label={`Remove ${o.name}`}
              className={optionAction}
              onClick={() => onChange(options.filter((x) => x.id !== o.id))}
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
      <div className={cn("flex gap-1", options.length > 0 && "mt-1")}>
        <Input
          value={draft}
          placeholder="Add an option"
          aria-label="New option name"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button
          size="icon"
          variant="subtle"
          className="h-8 w-8"
          aria-label="Add option"
          disabled={!draft.trim()}
          onClick={add}
        >
          <Plus size={16} />
        </Button>
      </div>
    </div>
  );
}

function PrecisionSelect({
  config,
  setConfig,
  fallback = "auto",
}: { config: FieldConfig; setConfig: (c: FieldConfig) => void; fallback?: string | number }) {
  return (
    <label className="min-w-0 flex-1">
      <span className={label}>Decimal places</span>
      <Select
        value={String(config.precision ?? fallback)}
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
        className={fieldSelect}
      />
    </label>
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
          <PrecisionSelect
            config={config}
            setConfig={setConfig}
            fallback={type === "currency" ? 2 : "auto"}
          />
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
            className={fieldSelect}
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
              className={fieldSelect}
            />
          </label>
          <label className={switchRow}>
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
        <label className={switchRow}>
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
            placeholder="Choose a table"
            onValueChange={(v) => setConfig({ ...config, tableId: v })}
            options={bundle.tables.map((t) => ({
              value: t.id,
              label: t.id === tableId ? `${t.name} (this table)` : t.name,
            }))}
            className={fieldSelect}
          />
          {fieldId ? null : (
            <p className="mt-1.5 text-[12px] leading-4 text-[var(--text-secondary)] [text-wrap:pretty]">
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
          <p className="text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
            Add a “Link to another record” field to this table first.
          </p>
        );
      return (
        <div className="flex flex-col gap-2">
          <label>
            <span className={label}>Linked field</span>
            <Select
              value={config.linkFieldId ?? ""}
              placeholder="Choose a link field"
              onValueChange={(v) => setConfig({ ...config, linkFieldId: v, fieldId: undefined })}
              options={links.map((f) => ({ value: f.id, label: f.name }))}
              className={fieldSelect}
            />
          </label>
          {type !== "count" && link ? (
            <label>
              <span className={label}>
                Field in{" "}
                {bundle.tables.find((t) => t.id === link.config.tableId)?.name ??
                  "the linked table"}
              </span>
              <Select
                value={config.fieldId ?? ""}
                placeholder="Choose a field"
                onValueChange={(v) => setConfig({ ...config, fieldId: v })}
                options={targetFields.map((f) => ({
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
                className={fieldSelect}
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
                className={fieldSelect}
              />
            </label>
          ) : null}
          {type === "rollup" && (config.fn ?? "sum") !== "concat" ? (
            <PrecisionSelect config={config} setConfig={setConfig} />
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
            aria-label="Formula"
            spellCheck={false}
            className="font-mono text-[13px]"
            placeholder={'prop("Price") * prop("Quantity")'}
          />
          <div className={cn("flex flex-wrap gap-1", names.length > 0 && "mt-1")}>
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
                title={`Insert prop("${f.name}")`}
                className="easel-hover flex h-5 max-w-[160px] items-center rounded-[4px] bg-[var(--bg-hover)] px-1.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]"
              >
                <span className="truncate">{f.name}</span>
              </button>
            ))}
          </div>
          <p className="mb-2 mt-1.5 text-[12px] leading-4 text-[var(--text-secondary)] [text-wrap:pretty]">
            Uses Easel’s formula language. Click a field above to insert it. Results can be
            filtered, sorted, grouped and summarised like any other field.
          </p>
          {config.resultKind === undefined || config.resultKind === "number" ? (
            <PrecisionSelect config={config} setConfig={setConfig} />
          ) : null}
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
              <p className="text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
                Create an automation that starts “When a button is pressed” first.
              </p>
            ) : (
              <Select
                value={config.automationId ?? ""}
                placeholder={automations ? "Choose an automation" : "Loading…"}
                disabled={!automations}
                onValueChange={(v) => setConfig({ ...config, automationId: v })}
                options={(automations ?? [])
                  .filter((a) => a.trigger.type === "button")
                  .map((a) => ({ value: a.id, label: a.name }))}
                className={fieldSelect}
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
  // A new field's type follows its name ("Due date" is a date) until someone picks one.
  const [typePicked, setTypePicked] = useState(!!field);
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
    if (busy) return;
    setBusy(true);
    try {
      const payload = {
        name: name.trim() || FIELD_META[type].label,
        type,
        // An edit is merged over the stored config, so a setting being cleared has to be sent
        // as empty rather than left out, or the old value would survive the save.
        config: field
          ? { ...config, precision: config.precision ?? null, description }
          : { ...config, description: description || undefined },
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
      toast((e as Error).message || "Could not save the field", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="flex w-[min(340px,calc(100vw-16px))] flex-col gap-3 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Input
        autoFocus
        value={name}
        placeholder={field ? "Field name" : FIELD_META[type].label}
        maxLength={120}
        onChange={(e) => {
          setName(e.target.value);
          if (typePicked) return;
          const next = suggestFieldType(e.target.value) ?? { type: "text" as const, config: {} };
          if (next.type === type && JSON.stringify(next.config) === JSON.stringify(config)) return;
          setType(next.type);
          setConfig(next.config);
        }}
        aria-label="Field name"
      />
      <TypePicker
        value={type}
        disabled={disabled}
        onChange={(t) => {
          setTypePicked(true);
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
        // Changing a setting is choosing: the name stops steering the type and its settings.
        setConfig={(next) => {
          setTypePicked(true);
          setConfig(next);
        }}
        fieldId={field?.id ?? null}
      />
      <label>
        <span className={label}>Description</span>
        <Input
          value={description}
          placeholder="Shown when you hover the field’s name"
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      {typeChanged ? (
        <p
          className={cn(
            "rounded-[8px] px-2 py-1.5 text-[12px] leading-4 [text-wrap:pretty]",
            lossy
              ? "bg-[var(--color-bg-red)] text-[var(--color-text-red)]"
              : "bg-[var(--bg-hover)] text-[var(--text-secondary)]",
          )}
        >
          {lossy
            ? "This field’s stored values will be removed, because the new type is computed."
            : "Existing values are converted where they can be; values that don’t fit are cleared."}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button variant="subtle" size="sm" disabled={busy} onClick={() => onDone()}>
          Cancel
        </Button>
        <Button variant="primary" size="sm" type="submit" loading={busy}>
          {field ? "Save field" : "Create field"}
        </Button>
      </div>
    </form>
  );
}
