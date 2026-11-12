"use client";

import { cn } from "@/lib/cn";
import { apiGet, apiPost } from "@/lib/fetcher";
import { inlineToPlain, plainToInline } from "@/lib/rich-text";
import { fileSrc, uploadFile } from "@/lib/upload";
import { Avatar } from "@/ui/avatar";
import { Chip } from "@/ui/chip";
import { ColorGrid } from "@/ui/color-picker";
import {
  Calendar,
  DateField,
  formatDateInput,
  formatTimeInput,
  isoFrom,
  parseDateInput,
  parseTimeInput,
  partsOf,
  useCalendarMonth,
} from "@/ui/date-picker";
import {
  Check,
  ChevronDown,
  ExternalLink,
  File as FileIcon,
  Loader2,
  MapPin,
  Plus,
  Search,
  X,
} from "@/ui/icons";
import { Checkbox, Input, Switch, Select as UiSelect } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { VerificationCell } from "@/ui/wiki/verification-cell";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  datePlaceholder,
  formatDateValue,
  localeDateOrder,
  localeUses12Hour,
  localeWeekStart,
} from "../properties/date";
import { formatNumber } from "../properties/number";
import { isPropertyValueEmpty, propertyType } from "../properties/registry";
import { formatUniqueId } from "../properties/unique_id";
import { statusGroupsOf } from "../types";
import type { PropertyDTO, RowDTO } from "../types";
import { useDatabase } from "./context";

export type CellProps = {
  property: PropertyDTO;
  row: RowDTO;
  value: any;
  readOnly?: boolean;
  variant?: "cell" | "field" | "card";
  onChange: (value: unknown) => void;
};

export function PropertyCell(props: CellProps) {
  const { property } = props;
  switch (property.type) {
    case "title":
      return <TitleCell {...props} />;
    case "text":
      return <TextCell {...props} />;
    case "number":
      return <NumberCell {...props} />;
    case "select":
    case "status":
      return <SelectCell {...props} multiple={false} />;
    case "multi_select":
      return <SelectCell {...props} multiple />;
    case "date":
      return <DateCell {...props} />;
    case "person":
    case "created_by":
    case "last_edited_by":
      return <PersonCell {...props} />;
    case "files":
      return <FilesCell {...props} />;
    case "checkbox":
      return <CheckboxCell {...props} />;
    case "url":
      return <UrlCell {...props} />;
    case "email":
      return <SimpleTextCell {...props} type="email" />;
    case "phone":
      return <SimpleTextCell {...props} type="tel" />;
    case "relation":
      return <RelationCell {...props} />;
    case "formula":
    case "rollup":
      return <ComputedCell {...props} />;
    case "created_time":
    case "last_edited_time":
      return <TimeCell {...props} />;
    case "unique_id":
      return (
        <span className="truncate text-[var(--text-secondary)]">
          {formatUniqueId(props.value, props.property.config)}
        </span>
      );
    case "button":
      return <ButtonCell {...props} />;
    case "place":
      return <PlaceCell {...props} />;
    case "verification":
      return <VerificationField {...props} />;
    default:
      return (
        <span className="truncate text-[var(--text-secondary)]">
          {propertyType(property.type).toText(props.value, property.config)}
        </span>
      );
  }
}

export const hasCardValue = (property: PropertyDTO, value: unknown) =>
  property.type === "checkbox" ||
  property.type === "button" ||
  !isPropertyValueEmpty(property, value);

function VerificationField({ row, value, readOnly }: CellProps) {
  const { refresh } = useDatabase();
  return <VerificationCell pageId={row.id} value={value} readOnly={readOnly} onChanged={refresh} />;
}

const cellBase =
  "flex min-h-[24px] w-full items-center gap-1 overflow-hidden text-[14px] outline-none";

const multilineBase = "flex min-h-[24px] w-full items-start gap-1 text-[14px] outline-none";

export const isMultilineField = (property: PropertyDTO, variant?: CellProps["variant"]) =>
  variant === "field" && property.config?.multiline === true;

function AutoTextarea({
  value,
  readOnly,
  onCommit,
  className,
}: {
  value: string;
  readOnly?: boolean;
  onCommit: (text: string) => void;
  className?: string;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight}px`;
  }, [draft]);

  return (
    <textarea
      ref={ref}
      rows={1}
      className={cn(
        multilineBase,
        "resize-none whitespace-pre-wrap break-words bg-transparent leading-[1.5]",
        className,
      )}
      value={draft}
      readOnly={readOnly}
      placeholder="Empty"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onCommit(draft)}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.currentTarget.blur();
      }}
    />
  );
}

function TitleCell({ property, value, row, readOnly, onChange, variant }: CellProps) {
  const { openRow } = useDatabase();
  const multiline = isMultilineField(property, variant);
  const [draft, setDraft] = useState(inlineToPlain(value) || row.title);
  useEffect(() => setDraft(inlineToPlain(value) || row.title), [value, row.title]);

  return (
    <div
      className={cn(
        "group/title flex w-full min-w-0 items-center",
        variant === "cell" ? "gap-1.5" : "gap-1",
      )}
    >
      {variant !== "field" ? (
        <span data-title-icon="" className="flex shrink-0">
          <PageIcon icon={row.icon} size={16} />
        </span>
      ) : null}
      {multiline ? (
        <AutoTextarea
          value={draft}
          readOnly={readOnly}
          onCommit={(text) => onChange(plainToInline(text))}
          className="flex-1 font-medium"
        />
      ) : (
        <input
          data-bare
          className={cn(cellBase, "flex-1 bg-transparent font-medium")}
          value={draft}
          readOnly={readOnly}
          placeholder="Untitled"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            if (draft !== (inlineToPlain(value) || row.title)) onChange(plainToInline(draft));
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.currentTarget.blur();
              openRow(row.id);
            }
          }}
        />
      )}
    </div>
  );
}

function TextCell({ property, value, readOnly, onChange, variant }: CellProps) {
  const [draft, setDraft] = useState(inlineToPlain(value));
  useEffect(() => setDraft(inlineToPlain(value)), [value]);
  if (isMultilineField(property, variant))
    return (
      <AutoTextarea
        value={inlineToPlain(value)}
        readOnly={readOnly}
        onCommit={(text) => onChange(plainToInline(text))}
      />
    );
  return (
    <input
      data-bare
      className={cn(cellBase, "bg-transparent")}
      value={draft}
      readOnly={readOnly}
      placeholder="Empty"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== inlineToPlain(value)) onChange(plainToInline(draft));
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

function SimpleTextCell({
  property,
  value,
  readOnly,
  onChange,
  variant,
  type,
}: CellProps & { type: "email" | "tel" }) {
  const [draft, setDraft] = useState(String(value ?? ""));
  const [editing, setEditing] = useState(false);
  useEffect(() => setDraft(String(value ?? "")), [value]);
  if (isMultilineField(property, variant))
    return <AutoTextarea value={String(value ?? "")} readOnly={readOnly} onCommit={onChange} />;

  if (!editing && value) {
    const text = String(value).trim();
    const href = type === "email" ? `mailto:${text}` : `tel:${text.replace(/[^\d+*#]/g, "")}`;
    return (
      <span className={cn(cellBase, "group/link")}>
        <a
          href={href}
          className="truncate underline decoration-[var(--text-quaternary)] underline-offset-2"
        >
          {text}
        </a>
        {!readOnly ? (
          <button
            type="button"
            className="ml-auto shrink-0 opacity-0 group-hover/link:opacity-60"
            onClick={() => setEditing(true)}
            aria-label="Edit"
          >
            <ExternalLink size={12} />
          </button>
        ) : null}
      </span>
    );
  }

  return (
    <input
      data-bare
      type={type}
      className={cn(cellBase, "bg-transparent")}
      value={draft}
      readOnly={readOnly}
      placeholder="Empty"
      autoFocus={editing}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={() => setEditing(true)}
      onBlur={() => {
        setEditing(false);
        if (draft !== String(value ?? "")) onChange(draft);
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

function NumberMeter({
  value,
  config,
}: {
  value: number;
  config: { showAs?: string; divideBy?: number; color?: string };
}) {
  const ratio = Math.min(1, Math.max(0, value / (config.divideBy || 100)));
  const color = `var(--color-text-${config.color ?? "blue"})`;
  if (config.showAs === "ring") {
    const radius = 7;
    const circumference = 2 * Math.PI * radius;
    return (
      <svg width={18} height={18} viewBox="0 0 18 18" className="shrink-0" aria-hidden>
        <circle cx={9} cy={9} r={radius} fill="none" stroke="var(--bg-active)" strokeWidth={2.5} />
        <circle
          cx={9}
          cy={9}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeDasharray={`${circumference * ratio} ${circumference}`}
          transform="rotate(-90 9 9)"
        />
      </svg>
    );
  }
  return (
    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-active)]">
      <span
        className="block h-full rounded-full"
        style={{ width: `${ratio * 100}%`, background: color }}
      />
    </span>
  );
}

function NumberCell({ property, value, readOnly, onChange }: CellProps) {
  const [draft, setDraft] = useState(value === null || value === undefined ? "" : String(value));
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setDraft(value === null || value === undefined ? "" : String(value));
  }, [value, editing]);

  const config = property.config as any;
  if (
    !editing &&
    (config.showAs === "bar" || config.showAs === "ring") &&
    typeof value === "number"
  )
    return (
      <button
        type="button"
        className="flex w-full items-center gap-2"
        onClick={() => !readOnly && setEditing(true)}
      >
        <NumberMeter value={value} config={config} />
        <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">
          {formatNumber(value, config)}
        </span>
      </button>
    );

  return (
    <input
      data-bare
      inputMode="decimal"
      className={cn(cellBase, "bg-transparent tabular-nums")}
      value={editing ? draft : formatNumber(value ?? null, config)}
      readOnly={readOnly}
      placeholder="Empty"
      autoFocus={editing && (config.showAs === "bar" || config.showAs === "ring")}
      onFocus={() => setEditing(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setEditing(false);
        const parsed = propertyType("number").parse(draft, config);
        const next = parsed === undefined ? (value ?? null) : parsed;
        if (next !== (value ?? null)) onChange(next);
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

function SelectCell({
  property,
  value,
  readOnly,
  onChange,
  multiple,
}: CellProps & { multiple: boolean }) {
  const { refresh } = useDatabase();
  const { toast } = useToast();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const chipVariant = property.type === "status" ? "status" : "tag";
  const selected = multiple ? ((value as string[]) ?? []) : value ? [value as string] : [];
  const options = property.options ?? [];
  const filtered = options.filter((o) => o.name.toLowerCase().includes(query.toLowerCase()));
  const exact = options.some((o) => o.name.toLowerCase() === query.trim().toLowerCase());

  const toggle = (id: string) => {
    if (multiple)
      onChange(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]);
    else {
      onChange(selected[0] === id ? null : id);
      setOpen(false);
    }
  };

  const statusGroups = property.type === "status" ? statusGroupsOf(property.config) : [];
  const grouped =
    property.type === "status"
      ? statusGroups.map((group, index) => ({
          group: group.id,
          label: group.name,
          options: filtered.filter(
            (o) =>
              (o.group ?? statusGroups[0]?.id) === group.id ||
              (index === 0 && !statusGroups.some((g) => g.id === o.group)),
          ),
        }))
      : [{ group: "all", label: "", options: filtered }];

  return (
    <Popover open={open} onOpenChange={readOnly ? undefined : setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn(cellBase, "flex-wrap text-left")} disabled={readOnly}>
          {selected.length ? (
            selected.map((id) => {
              const option = options.find((o) => o.id === id);
              return (
                <Chip key={id} color={option?.color ?? "default"} variant={chipVariant}>
                  {option?.name ?? "Unknown"}
                </Chip>
              );
            })
          ) : (
            <span className="text-[var(--text-tertiary)]">Empty</span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[260px] p-0">
        <div className="border-b border-[var(--border)] p-2">
          <Input
            autoFocus
            placeholder="Search for an option…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="max-h-[280px] overflow-y-auto easel-scroll p-1.5">
          {grouped.map((group) =>
            group.options.length ? (
              <div key={group.group} className="mb-1">
                {group.label ? (
                  <div className="px-1.5 pb-1 pt-1.5 text-[12px] font-medium text-[var(--text-tertiary)]">
                    {group.label}
                  </div>
                ) : null}
                {group.options.map((option) => (
                  <button
                    type="button"
                    key={option.id}
                    className="flex h-7 w-full items-center gap-2 rounded-[4px] px-1.5 hover:bg-[var(--bg-hover)]"
                    onClick={() => toggle(option.id)}
                  >
                    <Chip color={option.color} variant={chipVariant}>
                      {option.name}
                    </Chip>
                    {selected.includes(option.id) ? (
                      <Check size={14} className="ml-auto text-[var(--text-secondary)]" />
                    ) : null}
                  </button>
                ))}
              </div>
            ) : null,
          )}
          {query.trim() && !exact ? (
            <button
              type="button"
              className="flex h-7 w-full items-center gap-2 rounded-[4px] px-1.5 text-[13px] hover:bg-[var(--bg-hover)]"
              onClick={async () => {
                const name = query.trim();
                try {
                  await apiPost(`/api/properties/${property.id}/options`, { name });
                } catch (e) {
                  toast((e as Error).message || "Couldn't create option", { tone: "error" });
                  return;
                }
                onChange(multiple ? [...selected, `new:${name}`] : `new:${name}`);
                setQuery("");
                refresh();
              }}
            >
              <Plus size={14} /> Create “{query.trim()}”
            </button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function DateCell({ property, value, readOnly, onChange }: CellProps) {
  const config = property.config as any;
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<"start" | "end">("start");
  const v = value as {
    start?: string;
    end?: string | null;
    hasTime?: boolean;
    reminder?: unknown;
  } | null;
  const [month, setMonth] = useCalendarMonth(editing === "end" ? v?.end : v?.start);
  const hasRange = v?.end !== undefined && v?.end !== null;
  const locale = useMemo(
    () => ({
      order:
        config?.dateFormat === "month_day_year"
          ? ("mdy" as const)
          : config?.dateFormat === "day_month_year"
            ? ("dmy" as const)
            : config?.dateFormat === "year_month_day"
              ? ("ymd" as const)
              : localeDateOrder(),
      weekStart: localeWeekStart(),
      twelveHour:
        config?.timeFormat === "12" || (config?.timeFormat !== "24" && localeUses12Hour()),
    }),
    [config?.timeFormat, config?.dateFormat],
  );

  const setPart = (which: "start" | "end", parts: { y: number; m: number; d: number }) => {
    const existing = partsOf(which === "start" ? v?.start : v?.end);
    const iso = isoFrom({
      ...parts,
      hh: existing?.hh ?? 0,
      mm: existing?.mm ?? 0,
    });
    onChange({
      ...(v ?? {}),
      start: which === "start" ? iso : (v?.start ?? iso),
      ...(which === "end" ? { end: iso } : {}),
    });
  };

  const commitDate = (which: "start" | "end", text: string): boolean => {
    if (!text.trim()) {
      if (which === "start") onChange(null);
      else onChange({ ...(v ?? {}), end: null });
      return true;
    }
    const parsed = parseDateInput(text, locale.order);
    if (!parsed) return false;
    setPart(which, parsed);
    return true;
  };

  const commitTime = (which: "start" | "end", text: string): boolean => {
    const parsed = parseTimeInput(text);
    if (!parsed) return false;
    const existing = partsOf(which === "start" ? v?.start : v?.end);
    if (!existing) return false;
    const iso = isoFrom({ ...existing, hh: parsed.hh, mm: parsed.mm });
    onChange(which === "start" ? { ...(v ?? {}), start: iso } : { ...(v ?? {}), end: iso });
    return true;
  };

  return (
    <Popover open={open} onOpenChange={readOnly ? undefined : setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn(cellBase, "text-left")} disabled={readOnly}>
          {v?.start ? (
            <span className="truncate">{formatDateValue(v as any, config)}</span>
          ) : (
            <span className="text-[var(--text-tertiary)]">Empty</span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[290px] p-3">
        <div className="flex gap-1.5">
          <div className="flex-1">
            <DateField
              ariaLabel="Start date"
              placeholder={datePlaceholder(locale.order)}
              value={formatDateInput(v?.start, locale.order)}
              onCommit={(text) => commitDate("start", text)}
            />
          </div>
          {v?.hasTime && v?.start ? (
            <div className="w-[86px]">
              <DateField
                ariaLabel="Start time"
                placeholder={locale.twelveHour ? "H:MM AM" : "HH:MM"}
                value={formatTimeInput(v.start, locale.twelveHour)}
                onCommit={(text) => commitTime("start", text)}
              />
            </div>
          ) : null}
        </div>

        {hasRange ? (
          <div className="mt-1.5 flex gap-1.5">
            <div className="flex-1">
              <DateField
                ariaLabel="End date"
                placeholder={datePlaceholder(locale.order)}
                value={formatDateInput(v?.end, locale.order)}
                onCommit={(text) => commitDate("end", text)}
              />
            </div>
            {v?.hasTime && v?.end ? (
              <div className="w-[86px]">
                <DateField
                  ariaLabel="End time"
                  placeholder={locale.twelveHour ? "H:MM AM" : "HH:MM"}
                  value={formatTimeInput(v.end, locale.twelveHour)}
                  onCommit={(text) => commitTime("end", text)}
                />
              </div>
            ) : null}
          </div>
        ) : null}

        {hasRange ? (
          <div className="mt-2 flex gap-1 rounded-[8px] bg-[var(--bg-hover)] p-0.5">
            {(["start", "end"] as const).map((which) => (
              <button
                key={which}
                type="button"
                onClick={() => setEditing(which)}
                className={cn(
                  "easel-hover h-6 flex-1 rounded-[4px] text-[12px] font-medium capitalize",
                  editing === which
                    ? "bg-[var(--bg-primary)] text-[var(--text-primary)]"
                    : "text-[var(--text-tertiary)]",
                )}
              >
                {which}
              </button>
            ))}
          </div>
        ) : null}

        <div className="mt-2">
          <Calendar
            weekStart={locale.weekStart}
            month={month}
            onMonthChange={setMonth}
            selected={v?.start}
            rangeEnd={v?.end}
            onSelect={(parts) => setPart(hasRange ? editing : "start", parts)}
          />
        </div>

        <div className="mt-2 flex flex-col gap-2 border-t border-[var(--border)] pt-2">
          <label className="flex items-center justify-between text-[13px]">
            End date
            <Switch
              checked={hasRange}
              onCheckedChange={(on) => {
                const start = v?.start ?? new Date().toISOString();
                const startParts = partsOf(start)!;
                onChange({
                  ...(v ?? {}),
                  start,
                  end: on ? isoFrom({ ...startParts, d: startParts.d + 1 }) : null,
                });
                if (!on) setEditing("start");
              }}
            />
          </label>
          <label className="flex items-center justify-between text-[13px]">
            Include time
            <Switch
              checked={!!v?.hasTime}
              onCheckedChange={(on) =>
                onChange({ ...(v ?? { start: new Date().toISOString() }), hasTime: on })
              }
            />
          </label>
          <UiSelect
            value={String((value as any)?.reminder?.amount ?? "none")}
            onValueChange={(amount) =>
              onChange({
                ...(v ?? { start: new Date().toISOString() }),
                reminder: amount === "none" ? null : { unit: "day", amount: Number(amount) },
              })
            }
            options={[
              { value: "none", label: "No reminder" },
              { value: "0", label: "On the day" },
              { value: "1", label: "1 day before" },
              { value: "2", label: "2 days before" },
              { value: "7", label: "1 week before" },
            ]}
          />
          {v?.start ? (
            <button
              type="button"
              className="easel-hover h-7 rounded-[4px] text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              onClick={() => {
                onChange(null);
                setOpen(false);
              }}
            >
              Clear
            </button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function PersonCell({ property, value, readOnly, onChange }: CellProps) {
  const { members } = useDatabase();
  const [query, setQuery] = useState("");
  const selected = (value as string[]) ?? [];
  const single = property.config?.limit === "single";
  const computed = ["created_by", "last_edited_by"].includes(property.type);

  const content = selected.length ? (
    <span className="flex flex-wrap items-center gap-1">
      {selected.map((id) => {
        const member = members.find((m) => m.id === id);
        return (
          <span
            key={id}
            className="flex items-center gap-1 rounded-full bg-[var(--bg-hover)] py-0.5 pl-0.5 pr-1.5"
          >
            <Avatar name={member?.name ?? "?"} src={member?.avatarUrl} userId={id} size={16} />
            <span className="text-[12px]">{member?.name ?? "Unknown"}</span>
          </span>
        );
      })}
    </span>
  ) : (
    <span className="text-[var(--text-tertiary)]">Empty</span>
  );

  if (readOnly || computed) return <span className={cellBase}>{content}</span>;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={cn(cellBase, "text-left")}>
          {content}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[260px] p-0">
        <div className="border-b border-[var(--border)] p-2">
          <Input
            autoFocus
            placeholder="Search for a person…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="max-h-[280px] overflow-y-auto easel-scroll p-1.5">
          {members
            .filter((m) => m.name.toLowerCase().includes(query.toLowerCase()))
            .map((m) => (
              <button
                type="button"
                key={m.id}
                className="flex h-8 w-full items-center gap-2 rounded-[4px] px-1.5 hover:bg-[var(--bg-hover)]"
                onClick={() =>
                  onChange(
                    single
                      ? selected[0] === m.id
                        ? []
                        : [m.id]
                      : selected.includes(m.id)
                        ? selected.filter((s) => s !== m.id)
                        : [...selected, m.id],
                  )
                }
              >
                <Avatar name={m.name} src={m.avatarUrl} userId={m.id} size={20} />
                <span className="truncate text-[14px]">{m.name}</span>
                {selected.includes(m.id) ? <Check size={14} className="ml-auto" /> : null}
              </button>
            ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function FilesCell({ value, readOnly, onChange }: CellProps) {
  const { fileRefs } = useDatabase();
  const { toast } = useToast();
  const [uploading, setUploading] = useState(false);
  const ids = (value as string[]) ?? [];

  return (
    <div className={cn(cellBase, "flex-wrap")}>
      {ids.map((id) => {
        const file = fileRefs.get(id);
        const isImage = file?.mime.startsWith("image/");
        return (
          <span key={id} className="group/file relative flex items-center gap-1">
            {isImage ? (
              <img
                src={fileSrc(id, "thumb")}
                alt={file?.name ?? ""}
                className="h-5 w-5 rounded-[3px] object-cover"
              />
            ) : (
              <FileIcon size={14} className="text-[var(--text-secondary)]" />
            )}
            <a
              href={fileSrc(id)}
              target="_blank"
              rel="noopener noreferrer"
              className="max-w-[120px] truncate text-[12px] underline decoration-[var(--text-quaternary)]"
            >
              {file?.name ?? "File"}
            </a>
            {!readOnly ? (
              <button
                type="button"
                className="opacity-0 transition-opacity group-hover/file:opacity-60"
                onClick={() => onChange(ids.filter((i) => i !== id))}
                aria-label="Remove file"
              >
                <X size={11} />
              </button>
            ) : null}
          </span>
        );
      })}
      {!readOnly ? (
        <label className="flex cursor-pointer items-center gap-1 text-[12px] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]">
          {uploading ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
          <input
            type="file"
            multiple
            className="hidden"
            onChange={async (e) => {
              const files = [...(e.target.files ?? [])];
              if (!files.length) return;
              setUploading(true);
              try {
                const uploaded = await Promise.all(files.map((f) => uploadFile(f)));
                onChange([...ids, ...uploaded]);
              } catch (err) {
                toast((err as Error).message || "Couldn't upload the file", { tone: "error" });
              } finally {
                setUploading(false);
              }
            }}
          />
        </label>
      ) : null}
    </div>
  );
}

function CheckboxCell({ value, readOnly, onChange }: CellProps) {
  return (
    <span className={cellBase}>
      <Checkbox checked={!!value} onCheckedChange={onChange} disabled={readOnly} />
    </span>
  );
}

const hostnameOf = (text: string) => {
  try {
    return new URL(text.startsWith("http") ? text : `https://${text}`).hostname || text;
  } catch {
    return text;
  }
};

function UrlCell({ property, value, readOnly, onChange, variant }: CellProps) {
  const multiline = isMultilineField(property, variant);
  const [draft, setDraft] = useState(String(value ?? ""));
  const [editing, setEditing] = useState(false);
  useEffect(() => setDraft(String(value ?? "")), [value]);

  if (!editing && value)
    return (
      <span className={cn(multiline ? multilineBase : cellBase, "group/url")}>
        <a
          href={String(value).startsWith("http") ? String(value) : `https://${value}`}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            "underline decoration-[var(--text-quaternary)] underline-offset-2",
            multiline ? "break-all" : "truncate",
          )}
        >
          {property.config?.showFullUrl === false ? hostnameOf(String(value)) : String(value)}
        </a>
        {!readOnly ? (
          <button
            type="button"
            className="ml-auto opacity-0 group-hover/url:opacity-60"
            onClick={() => setEditing(true)}
            aria-label="Edit link"
          >
            <ExternalLink size={12} />
          </button>
        ) : null}
      </span>
    );

  return (
    <input
      data-bare
      className={cn(cellBase, "bg-transparent")}
      value={draft}
      readOnly={readOnly}
      placeholder="Empty"
      autoFocus={editing}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={() => setEditing(true)}
      onBlur={() => {
        setEditing(false);
        if (draft !== String(value ?? "")) onChange(draft);
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

function RelationCell({ property, value, readOnly, onChange }: CellProps) {
  const { pageRefs, registerPageRefs } = useDatabase();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ id: string; title: string; icon: any }[]>([]);
  const ids = (value as string[]) ?? [];

  useEffect(() => registerPageRefs(ids), [ids.join(",")]);

  useEffect(() => {
    if (!open || !property.config?.targetDatabaseId) return;
    let cancelled = false;
    apiGet<{ rows: RowDTO[] }>(
      `/api/databases/${property.config.targetDatabaseId}/rows?q=${encodeURIComponent(query)}&limit=25`,
    )
      .then((r) => {
        if (!cancelled)
          setResults(r.rows.map((row) => ({ id: row.id, title: row.title, icon: row.icon })));
      })
      .catch(() => {
        if (!cancelled) setResults([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, query, property.config?.targetDatabaseId]);

  const content = ids.length ? (
    <span className="flex flex-wrap gap-1">
      {ids.map((id) => (
        <span
          key={id}
          className="flex items-center gap-1 rounded-[3px] bg-[var(--bg-hover)] px-1 text-[12px]"
        >
          <PageIcon icon={pageRefs.get(id)?.icon} size={13} />
          <span className="max-w-[140px] truncate underline decoration-[var(--text-quaternary)]">
            {pageRefs.get(id)?.title ?? "Untitled"}
          </span>
        </span>
      ))}
    </span>
  ) : (
    <span className="text-[var(--text-tertiary)]">Empty</span>
  );

  if (readOnly) return <span className={cellBase}>{content}</span>;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn(cellBase, "text-left")}>
          {content}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[300px] p-0">
        <div className="flex items-center gap-2 border-b border-[var(--border)] p-2">
          <Search size={14} className="text-[var(--text-tertiary)]" />
          <Input
            autoFocus
            placeholder="Search for a page…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="bg-transparent"
          />
        </div>
        <div className="max-h-[300px] overflow-y-auto easel-scroll p-1.5">
          {results.map((r) => (
            <button
              type="button"
              key={r.id}
              className="flex h-8 w-full items-center gap-2 rounded-[4px] px-1.5 hover:bg-[var(--bg-hover)]"
              onClick={() =>
                onChange(ids.includes(r.id) ? ids.filter((i) => i !== r.id) : [...ids, r.id])
              }
            >
              <PageIcon icon={r.icon} size={16} />
              <span className="truncate text-[14px]">{r.title || "Untitled"}</span>
              {ids.includes(r.id) ? <Check size={14} className="ml-auto" /> : null}
            </button>
          ))}
          {query.trim() ? (
            <button
              type="button"
              className="flex h-8 w-full items-center gap-2 rounded-[4px] px-1.5 text-[13px] hover:bg-[var(--bg-hover)]"
              onClick={async () => {
                let created: { row: RowDTO };
                try {
                  created = await apiPost<{ row: RowDTO }>(
                    `/api/databases/${property.config.targetDatabaseId}/rows`,
                    { title: query.trim() },
                  );
                } catch (e) {
                  toast((e as Error).message || "Couldn't create page", { tone: "error" });
                  return;
                }
                onChange([...ids, created.row.id]);
                setQuery("");
              }}
            >
              <Plus size={14} /> Create “{query.trim()}”
            </button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ComputedCell({ property, value, variant }: CellProps) {
  const core = propertyType(property.type);
  const multiline = isMultilineField(property, variant);
  const text = core.toText(value, property.config, { options: property.options });
  const config = property.config as any;
  if (config?.resultType === "boolean" || typeof value === "boolean")
    return (
      <span className={cellBase}>
        <Checkbox checked={!!value} onCheckedChange={() => {}} disabled />
      </span>
    );
  if (typeof value === "number" && (config?.showAs === "bar" || config?.showAs === "ring"))
    return (
      <span className={cn(cellBase, "gap-2")}>
        <NumberMeter value={value} config={{ ...config, divideBy: config.divideBy ?? 100 }} />
        <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">{text}</span>
      </span>
    );
  return (
    <span
      className={cn(
        multiline ? `${multilineBase} whitespace-pre-wrap break-words` : `${cellBase} truncate`,
        "text-[var(--text-secondary)]",
      )}
      title={multiline ? undefined : text}
    >
      {text || <span className="text-[var(--text-tertiary)]">Empty</span>}
    </span>
  );
}

function TimeCell({ property, value }: CellProps) {
  const core = propertyType(property.type);
  return (
    <span className={cn(cellBase, "truncate text-[var(--text-secondary)]")}>
      {value ? core.toText(value as any, property.config) : ""}
    </span>
  );
}

function ButtonCell({ property, row }: CellProps) {
  const { refresh } = useDatabase();
  const { toast } = useToast();
  const [running, setRunning] = useState(false);
  const config = property.config as any;
  return (
    <button
      type="button"
      className="h-6 rounded-[4px] border border-[var(--border-strong)] px-2 text-[12px] hover:bg-[var(--bg-hover)]"
      disabled={running}
      onClick={async () => {
        setRunning(true);
        try {
          await apiPost(`/api/rows/${row.id}/button`, { propertyId: property.id });
          refresh();
        } catch (e) {
          toast((e as Error).message || "The button could not finish", { tone: "error" });
        } finally {
          setRunning(false);
        }
      }}
    >
      {running ? <Loader2 size={12} className="animate-spin" /> : (config.label ?? "Click")}
    </button>
  );
}

function PlaceCell({ value, readOnly, onChange }: CellProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<
    { name: string; lat: number; lng: number; address: string }[]
  >([]);
  const place = value as { name: string; lat: number; lng: number; address?: string } | null;

  if (readOnly || !onChange)
    return (
      <span className={cellBase}>
        {place ? (
          <>
            <MapPin size={13} className="text-[var(--text-secondary)]" />
            <span className="truncate">{place.name}</span>
          </>
        ) : (
          <span className="text-[var(--text-tertiary)]">Empty</span>
        )}
      </span>
    );

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={cn(cellBase, "text-left")}>
          {place ? (
            <>
              <MapPin size={13} className="text-[var(--text-secondary)]" />
              <span className="truncate">{place.name}</span>
            </>
          ) : (
            <span className="text-[var(--text-tertiary)]">Empty</span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[300px] p-2">
        <Input
          autoFocus
          placeholder="Search for a place…"
          value={query}
          onChange={async (e) => {
            setQuery(e.target.value);
            if (e.target.value.length > 2) {
              const res = await apiGet<{ places: any[] }>(
                `/api/places?q=${encodeURIComponent(e.target.value)}`,
              ).catch(() => ({ places: [] }));
              setResults(res.places);
            }
          }}
        />
        <div className="mt-2 max-h-[240px] overflow-y-auto easel-scroll">
          {results.map((r) => (
            <button
              type="button"
              key={`${r.lat},${r.lng}`}
              className="flex w-full flex-col rounded-[4px] px-2 py-1.5 text-left hover:bg-[var(--bg-hover)]"
              onClick={() => onChange(r)}
            >
              <span className="text-[14px]">{r.name}</span>
              <span className="text-[12px] text-[var(--text-tertiary)]">{r.address}</span>
            </button>
          ))}
        </div>
        {place ? (
          <a
            className="mt-2 block text-[12px] text-[var(--accent)]"
            href={`https://www.openstreetmap.org/?mlat=${place.lat}&mlon=${place.lng}#map=15/${place.lat}/${place.lng}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open in map
          </a>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

export { cellBase, multilineBase };
