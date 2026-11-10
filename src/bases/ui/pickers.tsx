"use client";

import { cn } from "@/lib/cn";
import { apiPatch, apiPost } from "@/lib/fetcher";
import { uploadFile } from "@/lib/upload";
import { Avatar } from "@/ui/avatar";
import { Chip } from "@/ui/chip";
import { Calendar, partsOf, useCalendarMonth } from "@/ui/date-picker";
import { Check, FileText, Loader2, Plus, Search, Upload, X } from "@/ui/icons";
import { Switch } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Attachment, BaseField, LinkRef, QueryResult, SelectOption } from "../types";
import { formatDateValue, normaliseDate } from "../values";
import { fileUrl } from "./cell-view";
import { useBase } from "./context";

const COLORS = ["blue", "green", "orange", "purple", "pink", "yellow", "red", "brown", "gray"];

const rowClass =
  "easel-hover flex h-[30px] w-full cursor-pointer items-center gap-2 rounded-[8px] px-2 text-left text-[14px] outline-none hover:bg-[var(--bg-hover)] data-[active=true]:bg-[var(--bg-hover)]";

function SearchInput({
  value,
  onChange,
  placeholder,
  onEnter,
  onKeyDown,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  onEnter?: () => void;
  onKeyDown?: (e: React.KeyboardEvent) => void;
}) {
  return (
    <div className="flex items-center gap-1.5 border-b border-[var(--border)] px-2.5 py-2">
      <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
      <input
        autoFocus
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (e.key === "Enter" && onEnter) {
            e.preventDefault();
            onEnter();
          }
        }}
        className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
      />
    </div>
  );
}

/** Pick one or several options; people who manage the base can add new ones by typing. */
export function SelectPicker({
  field,
  value,
  onChange,
  onFieldChange,
}: {
  field: BaseField;
  value: string[];
  onChange: (ids: string[]) => void;
  onFieldChange?: (field: BaseField) => void;
}) {
  const { baseId, canManage, setSchema } = useBase();
  const { toast } = useToast();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const multiple = field.type === "multi_select";
  const options = field.config.options ?? [];
  const q = query.trim().toLowerCase();
  const filtered = options.filter((o) => o.name.toLowerCase().includes(q));
  const exact = options.some((o) => o.name.toLowerCase() === q);
  const toggle = (id: string) => {
    if (multiple) onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
    else onChange(value[0] === id ? [] : [id]);
  };
  const create = async () => {
    const name = query.trim();
    if (!name) return;
    const option: SelectOption = {
      id: `opt${Date.now().toString(36)}`,
      name,
      color: COLORS[options.length % COLORS.length]!,
    };
    try {
      const res = await apiPatch<{ field: BaseField; schema: never }>(
        `/api/bases/${baseId}/fields/${field.id}`,
        {
          config: { options: [...options, option] },
        },
      );
      setSchema(res.schema);
      onFieldChange?.(res.field);
      const created = res.field.config.options?.find((o) => o.name === name);
      if (created) toggle(created.id);
      setQuery("");
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };
  const canCreate = canManage && q && !exact;
  const count = filtered.length + (canCreate ? 1 : 0);
  return (
    <div className="w-[260px]">
      {multiple && value.length ? (
        <div className="flex flex-wrap gap-1 border-b border-[var(--border)] p-2">
          {value.map((id) => {
            const o = options.find((x) => x.id === id);
            return o ? (
              <Chip key={id} color={o.color} onRemove={() => toggle(id)}>
                {o.name}
              </Chip>
            ) : null;
          })}
        </div>
      ) : null}
      <SearchInput
        value={query}
        onChange={(v) => {
          setQuery(v);
          setActive(0);
        }}
        placeholder={canManage ? "Find or create an option" : "Find an option"}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(count - 1, a + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (active < filtered.length) toggle(filtered[active]!.id);
            else if (canCreate) void create();
          }
        }}
      />
      <div className="easel-scroll max-h-[260px] overflow-y-auto p-1">
        {filtered.map((o, i) => (
          <button
            key={o.id}
            type="button"
            data-active={i === active}
            className={rowClass}
            onMouseEnter={() => setActive(i)}
            onClick={() => toggle(o.id)}
          >
            <Chip color={o.color}>{o.name}</Chip>
            {value.includes(o.id) ? (
              <Check size={14} className="ml-auto text-[var(--text-secondary)]" />
            ) : null}
          </button>
        ))}
        {canCreate ? (
          <button
            type="button"
            data-active={active === filtered.length}
            className={rowClass}
            onMouseEnter={() => setActive(filtered.length)}
            onClick={() => void create()}
          >
            <Plus size={14} className="text-[var(--text-tertiary)]" />
            <span className="text-[var(--text-secondary)]">Create</span>
            <Chip color={COLORS[options.length % COLORS.length]!}>{query.trim()}</Chip>
          </button>
        ) : null}
        {!filtered.length && !canCreate ? (
          <div className="px-2 py-2 text-[13px] text-[var(--text-tertiary)]">
            {options.length ? "No matching options" : "No options yet"}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function UserPicker({
  value,
  multiple,
  onChange,
}: { value: string[]; multiple: boolean; onChange: (ids: string[]) => void }) {
  const { members } = useBase();
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const list = members
    .filter((m) => !q || m.name.toLowerCase().includes(q) || m.username.toLowerCase().includes(q))
    .slice(0, 50);
  const toggle = (id: string) => {
    if (multiple) onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
    else onChange(value[0] === id ? [] : [id]);
  };
  return (
    <div className="w-[260px]">
      <SearchInput
        value={query}
        onChange={setQuery}
        placeholder="Find a person"
        onEnter={() => list[0] && toggle(list[0].id)}
      />
      <div className="easel-scroll max-h-[260px] overflow-y-auto p-1">
        {list.map((m) => (
          <button key={m.id} type="button" className={rowClass} onClick={() => toggle(m.id)}>
            <Avatar name={m.name} src={m.avatarUrl} userId={m.id} size={20} />
            <span className="truncate">{m.name}</span>
            {value.includes(m.id) ? (
              <Check size={14} className="ml-auto text-[var(--text-secondary)]" />
            ) : null}
          </button>
        ))}
        {!list.length ? (
          <div className="px-2 py-2 text-[13px] text-[var(--text-tertiary)]">Nobody matches</div>
        ) : null}
      </div>
    </div>
  );
}

export function DatePicker({
  field,
  value,
  onChange,
}: { field: BaseField; value: string | null; onChange: (v: string | null) => void }) {
  const includeTime = !!field.config.includeTime;
  const [month, setMonth] = useCalendarMonth(value);
  const [text, setText] = useState(value ? formatDateValue(field, value) : "");
  const [time, setTime] = useState(() =>
    value && value.length > 10 ? new Date(value).toTimeString().slice(0, 5) : "09:00",
  );
  useEffect(() => setText(value ? formatDateValue(field, value) : ""), [value]);
  const setDay = (parts: { y: number; m: number; d: number }) => {
    if (!includeTime) {
      onChange(
        `${parts.y}-${String(parts.m).padStart(2, "0")}-${String(parts.d).padStart(2, "0")}`,
      );
      return;
    }
    const [hh, mm] = time.split(":").map(Number);
    const local = new Date(parts.y, parts.m - 1, parts.d, hh ?? 9, mm ?? 0);
    onChange(local.toISOString());
  };
  const selected = value ? (value.length === 10 ? `${value}T00:00:00Z` : value) : null;
  return (
    <div className="w-[268px] p-2">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          const parsed = normaliseDate(text, includeTime);
          if (parsed || !text.trim()) onChange(parsed);
        }}
        placeholder={includeTime ? "2026-01-31 14:30" : "2026-01-31"}
        className="mb-2 h-7 w-full rounded-[8px] bg-[var(--bg-input)] px-2 text-[14px] shadow-[inset_0_0_0_1px_var(--border)] outline-none focus:shadow-[var(--shadow-focus)]"
      />
      <Calendar selected={selected} month={month} onMonthChange={setMonth} onSelect={setDay} />
      {includeTime ? (
        <label className="mt-2 flex items-center justify-between text-[13px] text-[var(--text-secondary)]">
          Time
          <input
            type="time"
            value={time}
            onChange={(e) => {
              setTime(e.target.value);
              const p = partsOf(selected);
              if (p) {
                const [hh, mm] = e.target.value.split(":").map(Number);
                onChange(new Date(p.y, p.m - 1, p.d, hh ?? 0, mm ?? 0).toISOString());
              }
            }}
            className="h-7 rounded-[8px] bg-[var(--bg-input)] px-2 text-[14px] shadow-[inset_0_0_0_1px_var(--border)] outline-none"
          />
        </label>
      ) : null}
      {value ? (
        <button
          type="button"
          className={cn(rowClass, "mt-1 text-[var(--text-secondary)]")}
          onClick={() => onChange(null)}
        >
          <X size={14} /> Clear
        </button>
      ) : null}
    </div>
  );
}

export function AttachmentEditor({
  value,
  onChange,
}: { value: Attachment[]; onChange: (v: Attachment[]) => void }) {
  const { baseId } = useBase();
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  const latest = useRef(value);
  latest.current = value;
  const add = async (files: FileList | File[]) => {
    for (const file of Array.from(files).slice(0, 20)) {
      setBusy((n) => n + 1);
      try {
        const id = await uploadFile(file);
        const next = [
          ...latest.current,
          { id, name: file.name, size: file.size, mime: file.type || "application/octet-stream" },
        ];
        latest.current = next;
        onChange(next);
      } catch (e) {
        toast((e as Error).message || "Upload failed", { tone: "error" });
      } finally {
        setBusy((n) => n - 1);
      }
    }
  };
  return (
    <div
      className="w-[300px] p-2"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        void add(e.dataTransfer.files);
      }}
    >
      <div className="flex flex-col gap-1">
        {value.map((a) => (
          <div
            key={a.id}
            className="group flex items-center gap-2 rounded-[8px] px-1 py-1 hover:bg-[var(--bg-hover)]"
          >
            {a.mime.startsWith("image/") ? (
              <img
                src={fileUrl(baseId, a.id, "thumb")}
                alt=""
                className="h-8 w-8 rounded-[6px] object-cover"
              />
            ) : (
              <span className="flex h-8 w-8 items-center justify-center rounded-[6px] bg-[var(--bg-hover)]">
                <FileText size={14} />
              </span>
            )}
            <a
              href={fileUrl(baseId, a.id)}
              target="_blank"
              rel="noreferrer"
              className="min-w-0 flex-1 truncate text-[13px] hover:underline"
            >
              {a.name}
            </a>
            <button
              type="button"
              aria-label={`Remove ${a.name}`}
              className="rounded-[6px] p-1 text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-active)] group-hover:opacity-100"
              onClick={() => onChange(value.filter((x) => x.id !== a.id))}
            >
              <X size={13} />
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        onClick={() => input.current?.click()}
        className="easel-hover mt-1 flex h-16 w-full flex-col items-center justify-center gap-1 rounded-[10px] border border-dashed border-[var(--border-strong)] text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
      >
        {busy ? <Loader2 size={16} className="easel-spin" /> : <Upload size={16} />}
        {busy ? "Uploading…" : "Drop files or click to upload"}
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => e.target.files && void add(e.target.files)}
      />
    </div>
  );
}

/** Search the linked table and pick records. */
export function LinkPicker({
  field,
  value,
  onChange,
}: { field: BaseField; value: LinkRef[]; onChange: (v: LinkRef[]) => void }) {
  const { baseId, table } = useBase();
  const target = field.config.tableId ? table(field.config.tableId) : undefined;
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<LinkRef[] | null>(null);
  useEffect(() => {
    if (!target) return;
    const timer = setTimeout(() => {
      apiPost<QueryResult>(`/api/bases/${baseId}/tables/${target.id}/query`, {
        search: query.trim() || undefined,
        limit: 30,
        fieldIds: target.primaryFieldId ? [target.primaryFieldId] : undefined,
        withTotal: false,
        filter: null,
        groupBy: null,
        sorts: [],
      })
        .then((res) =>
          setResults(
            res.records.map((r) => ({
              id: r.id,
              label: String((target.primaryFieldId && r.cells[target.primaryFieldId]) ?? ""),
            })),
          ),
        )
        .catch(() => setResults([]));
    }, 150);
    return () => clearTimeout(timer);
  }, [query, target?.id, baseId]);
  const ids = useMemo(() => new Set(value.map((v) => v.id)), [value]);
  if (!target)
    return (
      <div className="p-3 text-[13px] text-[var(--text-tertiary)]">
        The linked table was deleted.
      </div>
    );
  return (
    <div className="w-[300px]">
      {value.length ? (
        <div className="flex flex-wrap gap-1 border-b border-[var(--border)] p-2">
          {value.map((l) => (
            <span
              key={l.id}
              className="inline-flex h-[22px] items-center gap-1 rounded-[4px] bg-[var(--accent-bg)] px-1.5 text-[12px] text-[var(--accent)]"
            >
              <span className="max-w-[160px] truncate">{l.label || `Record ${l.id}`}</span>
              <button
                type="button"
                aria-label="Unlink"
                onClick={() => onChange(value.filter((v) => v.id !== l.id))}
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <SearchInput
        value={query}
        onChange={setQuery}
        placeholder={`Find a record in ${target.name}`}
      />
      <div className="easel-scroll max-h-[260px] overflow-y-auto p-1">
        {results === null ? (
          <div className="px-2 py-2 text-[13px] text-[var(--text-tertiary)]">Searching…</div>
        ) : results.length ? (
          results.map((r) => (
            <button
              key={r.id}
              type="button"
              className={rowClass}
              onClick={() =>
                onChange(ids.has(r.id) ? value.filter((v) => v.id !== r.id) : [...value, r])
              }
            >
              <span className="truncate">
                {r.label || <span className="text-[var(--text-tertiary)]">Unnamed record</span>}
              </span>
              {ids.has(r.id) ? (
                <Check size={14} className="ml-auto shrink-0 text-[var(--text-secondary)]" />
              ) : null}
            </button>
          ))
        ) : (
          <div className="px-2 py-2 text-[13px] text-[var(--text-tertiary)]">No records match</div>
        )}
      </div>
    </div>
  );
}

export { Switch };
