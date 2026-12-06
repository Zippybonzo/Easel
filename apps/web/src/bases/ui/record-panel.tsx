"use client";

import { cn } from "@/lib/cn";
import { chipVar } from "@/lib/colors";
import { apiGet } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { Icon } from "@/ui/icon";
import { ChevronDown, ChevronUp, Link2, Trash2, X } from "@/ui/icons";
import { Checkbox, Input, Textarea } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { RevealOnReady } from "@/ui/reveal";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useEffect, useState } from "react";
import type { Attachment, BaseField, LinkRef, RecordDTO } from "../types";
import { COMPUTED_TYPES } from "../types";
import { formatNumberValue, parseNumberText } from "../values";
import { CellView, Stars } from "./cell-view";
import { useBase } from "./context";
import { FIELD_META } from "./meta";
import { AttachmentEditor, DatePicker, LinkPicker, SelectPicker, UserPicker } from "./pickers";
import { RecordAccessButton } from "./record-access";

const control =
  "easel-hover min-h-8 w-full min-w-0 rounded-[6px] px-2 py-1 text-[14px] hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]";

const isEmpty = (value: unknown) =>
  value === null || value === undefined || value === "" || (Array.isArray(value) && !value.length);

function FieldControl({
  field,
  value,
  onChange,
  readOnly,
}: { field: BaseField; value: unknown; onChange: (v: unknown) => void; readOnly: boolean }) {
  const [draft, setDraft] = useState<string>("");
  const [focused, setFocused] = useState(false);
  const numeric = field.type === "number" || field.type === "currency" || field.type === "percent";
  useEffect(() => {
    // The record now follows live changes; one arriving mid-typing must not wipe the draft.
    if (focused) return;
    if (field.type === "percent" && typeof value === "number")
      setDraft(String(Math.round(value * 1e8) / 1e6));
    else setDraft(value === null || value === undefined ? "" : String(value));
  }, [value, field.type, focused]);
  if (readOnly || COMPUTED_TYPES.has(field.type)) {
    return (
      <div className={cn(control, "flex items-center hover:bg-transparent")}>
        {field.type === "button" ? (
          <span
            className="flex h-6 items-center rounded-[6px] px-2 text-[12px] font-medium"
            style={{ background: chipVar(field.config.color ?? "blue") }}
          >
            {field.config.label ?? "Run"}
          </span>
        ) : (
          <CellView field={field} value={value} wrap />
        )}
        {/* A button has no value and an unrated field already draws its empty stars. */}
        {isEmpty(value) && field.type !== "button" && field.type !== "rating" ? (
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
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            commitText();
          }}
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
          // At rest a number reads as the grid shows it (£39,039, 72%); focused, it is the
          // plain figure being typed.
          value={
            numeric && !focused && typeof value === "number"
              ? formatNumberValue(field, value)
              : draft
          }
          onChange={(e) => setDraft(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            commitText();
          }}
          onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
          placeholder="Empty"
          inputMode={numeric ? "decimal" : undefined}
          className={cn(
            "shadow-none hover:bg-[var(--bg-hover)] focus:shadow-[var(--shadow-focus)]",
            numeric && "tabular-nums",
          )}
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
              {isEmpty(value) ? <span className="text-[var(--text-tertiary)]">Empty</span> : null}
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
  loaded,
  link,
}: {
  tableId: string;
  recordId: number;
  /** The record as the view already holds it: shown at once, and kept in step with edits. */
  loaded?: RecordDTO;
  /** Where this record lives, for "Copy link". */
  link?: string;
  onClose: () => void;
  onWrite: (id: number, cells: Record<string, unknown>) => Promise<void>;
  onDelete: (record: RecordDTO) => Promise<void>;
  onStep?: (dir: 1 | -1) => void;
}) {
  const { baseId, fieldsOf, table, canEdit, memberById, dataVersion, bumpData } = useBase();
  const { toast } = useToast();
  const [record, setRecord] = useState<RecordDTO | null>(loaded ?? null);
  // Edits made in the grid, or by someone else, reach the view's copy first.
  useEffect(() => {
    if (loaded) setRecord(loaded);
  }, [loaded]);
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
      <div className="flex h-11 shrink-0 items-center gap-0.5 border-b border-[var(--border)] px-2">
        {onStep ? (
          <>
            <Tooltip label="Previous record">
              <Button
                size="icon"
                variant="subtle"
                aria-label="Previous record"
                onClick={() => onStep(-1)}
              >
                <ChevronUp size={16} />
              </Button>
            </Tooltip>
            <Tooltip label="Next record">
              <Button
                size="icon"
                variant="subtle"
                aria-label="Next record"
                onClick={() => onStep(1)}
              >
                <ChevronDown size={16} />
              </Button>
            </Tooltip>
          </>
        ) : null}
        <span className="ml-1.5 min-w-0 truncate text-[13px] text-[var(--text-secondary)]">
          {table(tableId)?.name}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-0.5 pl-2">
          {link ? (
            <Tooltip label="Copy link to record">
              <Button
                size="icon"
                variant="subtle"
                aria-label="Copy link to record"
                onClick={() => {
                  navigator.clipboard
                    .writeText(new URL(link, window.location.origin).toString())
                    .then(
                      () => toast("Link copied"),
                      () => toast("Could not copy the link", { tone: "error" }),
                    );
                }}
              >
                <Link2 size={16} />
              </Button>
            </Tooltip>
          ) : null}
          {canEdit && record ? (
            <RecordAccessButton
              tableId={tableId}
              record={record}
              // The grid and this panel load again, with the record's new lock.
              onChanged={bumpData}
            />
          ) : null}
          {canEdit && record ? (
            <Tooltip label="Delete record">
              <Button
                size="icon"
                variant="subtle"
                className="hover:text-[var(--danger)]"
                aria-label="Delete record"
                onClick={() => void onDelete(record)}
              >
                <Trash2 size={16} />
              </Button>
            </Tooltip>
          ) : null}
          <Tooltip label="Close" shortcut="Escape">
            <Button size="icon" variant="subtle" aria-label="Close" onClick={onClose}>
              <X size={16} />
            </Button>
          </Tooltip>
        </div>
      </div>
      <div className="easel-scroll min-h-0 flex-1 overflow-y-auto">
        {missing ? (
          <EmptyState
            compact
            title="This record no longer exists"
            description="It may have been deleted by someone else."
          />
        ) : (
          <RevealOnReady
            ready={!!record}
            skeleton={
              <div className="px-4 py-5 sm:px-6" aria-hidden>
                <div className="mb-1 flex h-8 items-center">
                  <Skeleton className="h-[24px] w-2/3" />
                </div>
                <div className="mb-5 flex h-4 items-center">
                  <Skeleton className="h-[11px] w-[220px]" />
                </div>
                <div className="flex flex-col gap-1">
                  {Array.from({ length: Math.min(8, fields.length) }).map((_, i) => (
                    <div key={i} className="flex h-8 items-center gap-2">
                      <Skeleton className="h-[13px] w-[110px] shrink-0" />
                      <span className="w-[40px] shrink-0 max-sm:hidden" />
                      <Skeleton className="h-[13px] flex-1" />
                    </div>
                  ))}
                </div>
              </div>
            }
          >
            {record ? (
              <div className="px-4 py-5 sm:px-6">
                <h2 className="mb-1 text-[24px] font-bold leading-8 [overflow-wrap:anywhere] [text-wrap:balance]">
                  {title ? (
                    String(typeof title === "object" ? "" : title)
                  ) : (
                    <span className="text-[var(--text-tertiary)]">Unnamed record</span>
                  )}
                </h2>
                <p className="mb-5 text-[12px] leading-4 tabular-nums text-[var(--text-tertiary)]">
                  #{record.id} · Created {relativeTime(record.createdAt)}
                  {record.createdBy
                    ? ` by ${memberById.get(record.createdBy)?.name ?? "someone"}`
                    : ""}{" "}
                  · Edited {relativeTime(record.updatedAt)}
                </p>
                <div className="flex flex-col gap-1">
                  {ordered.map((f) => (
                    <div
                      key={f.id}
                      className="grid grid-cols-[110px_minmax(0,1fr)] items-start gap-2 sm:grid-cols-[150px_minmax(0,1fr)]"
                    >
                      <div
                        className="flex h-8 min-w-0 items-center gap-1.5 text-[14px] text-[var(--text-secondary)]"
                        title={f.config.description || f.name}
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
