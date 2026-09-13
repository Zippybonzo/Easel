"use client";

import { cn } from "@/lib/cn";
import { apiGet, apiPost } from "@/lib/fetcher";
import { inlineToPlain, plainToInline } from "@/lib/rich-text";
import { fileSrc, uploadFile } from "@/lib/upload";
import { Avatar } from "@/ui/avatar";
import { Chip } from "@/ui/chip";
import { ColorGrid } from "@/ui/color-picker";
import { Checkbox, Input, Switch, Select as UiSelect } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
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
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatDateValue } from "../properties/date";
import { formatNumber } from "../properties/number";
import { propertyType } from "../properties/registry";
import { formatUniqueId } from "../properties/unique_id";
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
        <span className="truncate text-[var(--text-secondary)]">{formatUniqueId(props.value)}</span>
      );
    case "button":
      return <ButtonCell {...props} />;
    case "place":
      return <PlaceCell {...props} />;
    default:
      return <span className="truncate">{String(props.value ?? "")}</span>;
  }
}

const cellBase =
  "flex min-h-[24px] w-full items-center gap-1 overflow-hidden text-[14px] outline-none";

function TitleCell({ value, row, readOnly, onChange, variant }: CellProps) {
  const { openRow } = useDatabase();
  const [draft, setDraft] = useState(inlineToPlain(value) || row.title);
  useEffect(() => setDraft(inlineToPlain(value) || row.title), [value, row.title]);

  return (
    <div className="group/title flex w-full min-w-0 items-center gap-1">
      {variant !== "field" ? <PageIcon icon={row.icon} size={16} /> : null}
      <input
        className={cn(cellBase, "flex-1 bg-transparent font-medium")}
        value={draft}
        readOnly={readOnly}
        placeholder="Untitled"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => onChange(plainToInline(draft))}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.currentTarget.blur();
            openRow(row.id);
          }
        }}
      />
      {variant === "cell" ? (
        <button
          type="button"
          className="easel-grip shrink-0 rounded-[3px] border border-[var(--border-strong)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)] opacity-0 transition-opacity hover:bg-[var(--bg-hover)] group-hover/title:opacity-100"
          onClick={() => openRow(row.id)}
        >
          Open
        </button>
      ) : null}
    </div>
  );
}

function TextCell({ value, readOnly, onChange }: CellProps) {
  const [draft, setDraft] = useState(inlineToPlain(value));
  useEffect(() => setDraft(inlineToPlain(value)), [value]);
  return (
    <input
      className={cn(cellBase, "bg-transparent")}
      value={draft}
      readOnly={readOnly}
      placeholder="Empty"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onChange(plainToInline(draft))}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

function SimpleTextCell({ value, readOnly, onChange, type }: CellProps & { type: string }) {
  const [draft, setDraft] = useState(String(value ?? ""));
  useEffect(() => setDraft(String(value ?? "")), [value]);
  return (
    <input
      type={type}
      className={cn(cellBase, "bg-transparent")}
      value={draft}
      readOnly={readOnly}
      placeholder="Empty"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onChange(draft)}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

function NumberCell({ property, value, readOnly, onChange }: CellProps) {
  const [draft, setDraft] = useState(value === null || value === undefined ? "" : String(value));
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setDraft(value === null || value === undefined ? "" : String(value));
  }, [value, editing]);

  const config = property.config as any;
  if (!editing && config.showAs === "bar" && typeof value === "number")
    return (
      <button
        type="button"
        className="flex w-full items-center gap-2"
        onClick={() => !readOnly && setEditing(true)}
      >
        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-active)]">
          <span
            className="block h-full rounded-full"
            style={{
              width: `${Math.min(100, Math.max(0, (value / (config.divideBy || 100)) * 100))}%`,
              background: `var(--color-text-${config.color ?? "blue"})`,
            }}
          />
        </span>
        <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">
          {formatNumber(value, config)}
        </span>
      </button>
    );

  return (
    <input
      inputMode="decimal"
      className={cn(cellBase, "bg-transparent tabular-nums")}
      value={editing ? draft : formatNumber(value ?? null, config)}
      readOnly={readOnly}
      placeholder="Empty"
      onFocus={() => setEditing(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setEditing(false);
        const parsed = propertyType("number").parse(draft, config);
        onChange(parsed === undefined ? null : parsed);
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
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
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

  const grouped =
    property.type === "status"
      ? (["todo", "in_progress", "complete"] as const).map((group) => ({
          group,
          label: group === "todo" ? "To-do" : group === "in_progress" ? "In progress" : "Complete",
          options: filtered.filter((o) => (o.group ?? "todo") === group),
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
                <Chip key={id} color={option?.color ?? "default"}>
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
                  <div className="px-1.5 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-tertiary)]">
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
                    <Chip color={option.color}>{option.name}</Chip>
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
                await apiPost(`/api/properties/${property.id}/options`, { name: query.trim() });
                onChange(multiple ? [...selected, `new:${query.trim()}`] : `new:${query.trim()}`);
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
  const v = value as { start?: string; end?: string | null; hasTime?: boolean } | null;
  const toInput = (iso?: string | null, withTime?: boolean) =>
    iso ? new Date(iso).toISOString().slice(0, withTime ? 16 : 10) : "";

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
      <PopoverContent className="w-[280px] p-3">
        <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Start</label>
        <Input
          type={v?.hasTime ? "datetime-local" : "date"}
          value={toInput(v?.start, v?.hasTime)}
          onChange={(e) =>
            onChange(
              e.target.value
                ? {
                    ...(v ?? {}),
                    start: new Date(e.target.value).toISOString(),
                    hasTime: v?.hasTime ?? false,
                  }
                : null,
            )
          }
        />
        {v?.end !== undefined && v?.end !== null ? (
          <>
            <label className="mb-1 mt-2 block text-[12px] text-[var(--text-secondary)]">End</label>
            <Input
              type={v?.hasTime ? "datetime-local" : "date"}
              value={toInput(v?.end, v?.hasTime)}
              onChange={(e) =>
                onChange({
                  ...(v ?? {}),
                  end: e.target.value ? new Date(e.target.value).toISOString() : null,
                })
              }
            />
          </>
        ) : null}
        <div className="mt-3 flex flex-col gap-2">
          <label className="flex items-center justify-between text-[13px]">
            End date
            <Switch
              checked={v?.end !== undefined && v?.end !== null}
              onCheckedChange={(on) =>
                onChange({
                  ...(v ?? { start: new Date().toISOString() }),
                  end: on ? new Date(Date.now() + 86400000).toISOString() : null,
                })
              }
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
              className="h-7 rounded-[4px] text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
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

function UrlCell({ property, value, readOnly, onChange }: CellProps) {
  const [draft, setDraft] = useState(String(value ?? ""));
  const [editing, setEditing] = useState(false);
  useEffect(() => setDraft(String(value ?? "")), [value]);

  if (!editing && value)
    return (
      <span className={cn(cellBase, "group/url")}>
        <a
          href={String(value).startsWith("http") ? String(value) : `https://${value}`}
          target="_blank"
          rel="noopener noreferrer"
          className="truncate underline decoration-[var(--text-quaternary)] underline-offset-2"
        >
          {property.config?.showFullUrl === false
            ? new URL(String(value).startsWith("http") ? String(value) : `https://${value}`)
                .hostname
            : String(value)}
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
      className={cn(cellBase, "bg-transparent")}
      value={draft}
      readOnly={readOnly}
      placeholder="Empty"
      autoFocus={editing}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={() => setEditing(true)}
      onBlur={() => {
        setEditing(false);
        onChange(draft);
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

function RelationCell({ property, value, readOnly, onChange }: CellProps) {
  const { pageRefs, registerPageRefs } = useDatabase();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ id: string; title: string; icon: any }[]>([]);
  const ids = (value as string[]) ?? [];

  useEffect(() => registerPageRefs(ids), [ids.join(",")]);

  useEffect(() => {
    if (!property.config?.targetDatabaseId) return;
    apiGet<{ rows: RowDTO[] }>(
      `/api/databases/${property.config.targetDatabaseId}/rows?q=${encodeURIComponent(query)}&limit=25`,
    )
      .then((r) =>
        setResults(r.rows.map((row) => ({ id: row.id, title: row.title, icon: row.icon }))),
      )
      .catch(() => setResults([]));
  }, [query, property.config?.targetDatabaseId]);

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
    <Popover>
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
                const created = await apiPost<{ row: RowDTO }>(
                  `/api/databases/${property.config.targetDatabaseId}/rows`,
                  { title: query.trim() },
                );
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

function ComputedCell({ property, value }: CellProps) {
  const core = propertyType(property.type);
  const text = core.toText(value, property.config, { options: property.options });
  if (property.config?.resultType === "boolean" || typeof value === "boolean")
    return (
      <span className={cellBase}>
        <Checkbox checked={!!value} onCheckedChange={() => {}} disabled />
      </span>
    );
  return (
    <span className={cn(cellBase, "truncate text-[var(--text-secondary)]")} title={text}>
      {text || <span className="text-[var(--text-tertiary)]">Empty</span>}
    </span>
  );
}

function TimeCell({ property, value }: CellProps) {
  return (
    <span className={cn(cellBase, "truncate text-[var(--text-secondary)]")}>
      {value
        ? new Date(String(value)).toLocaleString("en-GB", {
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          })
        : ""}
    </span>
  );
}

function ButtonCell({ property, row }: CellProps) {
  const { database, refresh } = useDatabase();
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

export { cellBase };
