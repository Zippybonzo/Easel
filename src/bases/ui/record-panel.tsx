"use client";

import { cn } from "@/lib/cn";
import { chipVar } from "@/lib/colors";
import { apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { Icon } from "@/ui/icon";
import { ChevronDown, ChevronUp, Trash2, X } from "@/ui/icons";
import { Checkbox, Input, Textarea } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { RevealOnReady } from "@/ui/reveal";
import { Skeleton } from "@/ui/skeleton";
import { useEffect, useState } from "react";
import type { Attachment, BaseField, LinkRef, RecordDTO } from "../types";
import { COMPUTED_TYPES } from "../types";
import { parseNumberText } from "../values";
import { CellView, Stars } from "./cell-view";
import { useBase } from "./context";
import { FIELD_META } from "./meta";
import { AttachmentEditor, DatePicker, LinkPicker, SelectPicker, UserPicker } from "./pickers";

const control = "min-h-8 w-full rounded-[8px] px-2 py-1 text-[14px] hover:bg-[var(--bg-hover)]";

function FieldControl({
  field,
  value,
  onChange,
  readOnly,
}: { field: BaseField; value: unknown; onChange: (v: unknown) => void; readOnly: boolean }) {
  const [draft, setDraft] = useState<string>("");
  useEffect(() => {
    if (field.type === "percent" && typeof value === "number")
      setDraft(String(Math.round(value * 1e8) / 1e6));
    else setDraft(value === null || value === undefined ? "" : String(value));
  }, [value, field.type]);
  if (readOnly || COMPUTED_TYPES.has(field.type)) {
    return (
      <div className={cn(control, "flex items-center hover:bg-transparent")}>
        {field.type === "button" ? (
          <span
            className="rounded-[6px] px-2 py-0.5 text-[12px]"
            style={{ background: chipVar(field.config.color ?? "blue") }}
          >
            {field.config.label ?? "Run"}
          </span>
        ) : (
          <CellView field={field} value={value} wrap />
        )}
        {value === null || value === undefined || (Array.isArray(value) && !value.length) ? (
          <span className="text-[var(--text-tertiary)]">Empty</span>
        ) : null}
      </div>
    );
  }
  const commitText = () => {
    const current = value === null || value === undefined ? "" : String(value);
    if (["number", "currency", "percent"].includes(field.type)) {
      const n = parseNumberText(draft);
      const next =
        draft.trim() === "" ? null : n === null ? value : field.type === "percent" ? n / 100 : n;
      if (next !== value) onChange(next);
      return;
    }
    if (draft !== current) onChange(draft || null);
  };
  switch (field.type) {
    case "long_text":
      return (
        <Textarea
          value={draft}
          rows={4}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitText}
          placeholder="Empty"
        />
      );
    case "text":
    case "email":
    case "url":
    case "phone":
    case "number":
    case "currency":
    case "percent":
      return (
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitText}
          onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
          placeholder="Empty"
          inputMode={["number", "currency", "percent"].includes(field.type) ? "decimal" : undefined}
          className="shadow-none hover:bg-[var(--bg-hover)] focus:shadow-[var(--shadow-focus)]"
        />
      );
    case "checkbox":
      return (
        <div className="flex h-8 items-center px-2">
          <Checkbox checked={!!value} onCheckedChange={(v) => onChange(v)} />
        </div>
      );
    case "rating":
      return (
        <div className="flex h-8 items-center px-2">
          <Stars
            value={Number(value ?? 0)}
            max={field.config.max ?? 5}
            onChange={(n) => onChange(n)}
            size={16}
          />
        </div>
      );
    default: {
      let body: React.ReactNode = null;
      if (field.type === "single_select")
        body = (
          <SelectPicker
            field={field}
            value={value ? [String(value)] : []}
            onChange={(ids) => onChange(ids[0] ?? null)}
          />
        );
      if (field.type === "multi_select")
        body = <SelectPicker field={field} value={(value as string[]) ?? []} onChange={onChange} />;
      if (field.type === "user")
        body = (
          <UserPicker
            value={(value as string[]) ?? []}
            multiple={!!field.config.multiple}
            onChange={onChange}
          />
        );
      if (field.type === "date")
        body = <DatePicker field={field} value={(value as string) ?? null} onChange={onChange} />;
      if (field.type === "link")
        body = <LinkPicker field={field} value={(value as LinkRef[]) ?? []} onChange={onChange} />;
      if (field.type === "attachment")
        return <AttachmentEditor value={(value as Attachment[]) ?? []} onChange={onChange} />;
      return (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className={cn(control, "flex items-center text-left")}>
              <CellView field={field} value={value} wrap />
              {value === null || value === undefined || (Array.isArray(value) && !value.length) ? (
                <span className="text-[var(--text-tertiary)]">Empty</span>
              ) : null}
            </button>
          </PopoverTrigger>
          <PopoverContent className="p-0">{body}</PopoverContent>
        </Popover>
      );
    }
  }
}

/** The side panel for one record: every field, editable in place. */
export function RecordPanel({
  tableId,
  recordId,
  onClose,
  onWrite,
  onDelete,
  onStep,
}: {
  tableId: string;
  recordId: number;
  onClose: () => void;
  onWrite: (id: number, cells: Record<string, unknown>) => Promise<void>;
  onDelete: (record: RecordDTO) => Promise<void>;
  onStep?: (dir: 1 | -1) => void;
}) {
  const { baseId, fieldsOf, table, canEdit, memberById, dataVersion } = useBase();
  const [record, setRecord] = useState<RecordDTO | null>(null);
  const [missing, setMissing] = useState(false);
  const fields = fieldsOf(tableId);
  const primary = table(tableId)?.primaryFieldId;
  useEffect(() => {
    let live = true;
    setMissing(false);
    apiGet<{ record: RecordDTO }>(`/api/bases/${baseId}/tables/${tableId}/records/${recordId}`)
      .then((r) => live && setRecord(r.record))
      .catch(() => live && setMissing(true));
    return () => {
      live = false;
    };
  }, [baseId, tableId, recordId, dataVersion]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !(e.target as HTMLElement)?.closest(
          "input,textarea,[role=dialog] [data-radix-popper-content-wrapper]",
        )
      )
        onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const write = async (field: BaseField, value: unknown) => {
    if (!record) return;
    setRecord({ ...record, cells: { ...record.cells, [field.id]: value } });
    await onWrite(record.id, { [field.id]: value });
    const fresh = await apiGet<{ record: RecordDTO }>(
      `/api/bases/${baseId}/tables/${tableId}/records/${record.id}`,
    ).catch(() => null);
    if (fresh) setRecord(fresh.record);
  };
  const title = record && primary ? record.cells[primary] : null;
  const ordered = [
    ...fields.filter((f) => f.id === primary),
    ...fields.filter((f) => f.id !== primary),
  ];

  return (
    <aside
      className="easel-peek flex h-full w-[min(520px,100vw)] shrink-0 flex-col border-l border-[var(--border)] bg-[var(--bg-primary)]"
      aria-label="Record"
    >
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-[var(--border)] px-3">
        {onStep ? (
          <>
            <Button
              size="iconSm"
              variant="subtle"
              aria-label="Previous record"
              onClick={() => onStep(-1)}
            >
              <ChevronUp size={15} />
            </Button>
            <Button
              size="iconSm"
              variant="subtle"
              aria-label="Next record"
              onClick={() => onStep(1)}
            >
              <ChevronDown size={15} />
            </Button>
          </>
        ) : null}
        <span className="ml-1 truncate text-[13px] text-[var(--text-tertiary)]">
          {table(tableId)?.name}
        </span>
        <div className="ml-auto flex items-center gap-1">
          {canEdit && record ? (
            <Button
              size="iconSm"
              variant="subtle"
              aria-label="Delete record"
              onClick={() => void onDelete(record)}
            >
              <Trash2 size={14} />
            </Button>
          ) : null}
          <Button size="iconSm" variant="subtle" aria-label="Close" onClick={onClose}>
            <X size={15} />
          </Button>
        </div>
      </div>
      <div className="easel-scroll min-h-0 flex-1 overflow-y-auto">
        {missing ? (
          <p className="p-6 text-[14px] text-[var(--text-tertiary)]">This record was deleted.</p>
        ) : (
          <RevealOnReady
            ready={!!record}
            skeleton={
              <div className="px-6 py-5">
                <Skeleton className="mb-5 h-[28px] w-2/3" />
                {Array.from({ length: Math.min(8, fields.length) }).map((_, i) => (
                  <div key={i} className="mb-3 flex gap-3">
                    <Skeleton className="h-[14px] w-[110px]" />
                    <Skeleton className="h-[14px] flex-1" />
                  </div>
                ))}
              </div>
            }
          >
            {record ? (
              <div className="px-6 py-5">
                <h2 className="mb-1 text-[26px] font-bold leading-tight [overflow-wrap:anywhere]">
                  {title ? (
                    String(typeof title === "object" ? "" : title)
                  ) : (
                    <span className="text-[var(--text-tertiary)]">Unnamed record</span>
                  )}
                </h2>
                <p className="mb-5 text-[12px] text-[var(--text-tertiary)]">
                  #{record.id} · created {relativeTime(record.createdAt)}
                  {record.createdBy
                    ? ` by ${memberById.get(record.createdBy)?.name ?? "someone"}`
                    : ""}{" "}
                  · edited {relativeTime(record.updatedAt)}
                </p>
                <div className="flex flex-col gap-1">
                  {ordered.map((f) => (
                    <div key={f.id} className="grid grid-cols-[150px_1fr] items-start gap-2">
                      <div
                        className="flex h-8 items-center gap-1.5 text-[13px] text-[var(--text-secondary)]"
                        title={f.config.description ?? undefined}
                      >
                        <Icon
                          name={FIELD_META[f.type].icon}
                          size={14}
                          className="shrink-0 text-[var(--text-tertiary)]"
                        />
                        <span className="truncate">{f.name}</span>
                      </div>
                      <FieldControl
                        field={f}
                        value={record.cells[f.id]}
                        readOnly={!canEdit}
                        onChange={(v) => void write(f, v)}
                      />
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="h-[400px]" />
            )}
          </RevealOnReady>
        )}
      </div>
    </aside>
  );
}
