"use client";

import { formatCombo } from "@/lib/keyboard";
import { Popover, PopoverAnchor, PopoverContent } from "@/ui/popover";
import { useEffect, useRef, useState } from "react";
import type { Attachment, BaseField, LinkRef, RecordDTO } from "../../types";
import { formatNumberValue, parseNumberText } from "../../values";
import { AttachmentEditor, DatePicker, LinkPicker, SelectPicker, UserPicker } from "../pickers";

export type EditorExit = "down" | "up" | "right" | "left" | "stay" | "cancel";

export const INLINE_TYPES = new Set([
  "text",
  "email",
  "url",
  "phone",
  "number",
  "currency",
  "percent",
]);
export const POPOVER_TYPES = new Set([
  "single_select",
  "multi_select",
  "user",
  "date",
  "attachment",
  "link",
  "long_text",
]);

const toDraft = (field: BaseField, value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (field.type === "percent" && typeof value === "number")
    return String(Math.round(value * 1e8) / 1e6);
  if (typeof value === "number") return String(value);
  return String(value);
};

export function CellEditor({
  field,
  record,
  initial,
  onCommit,
  onExit,
}: {
  field: BaseField;
  record: RecordDTO;
  /** A typed character that opened the editor; replaces the value. */
  initial: string | null;
  onCommit: (value: unknown) => void;
  onExit: (how: EditorExit) => void;
}) {
  const value = record.cells[field.id];
  if (INLINE_TYPES.has(field.type))
    return (
      <InlineInput
        field={field}
        value={value}
        initial={initial}
        onCommit={onCommit}
        onExit={onExit}
      />
    );
  return (
    <PopoverEditor
      field={field}
      value={value}
      initial={initial}
      onCommit={onCommit}
      onExit={onExit}
    />
  );
}

function InlineInput({
  field,
  value,
  initial,
  onCommit,
  onExit,
}: {
  field: BaseField;
  value: unknown;
  initial: string | null;
  onCommit: (v: unknown) => void;
  onExit: (h: EditorExit) => void;
}) {
  const [draft, setDraft] = useState(initial ?? toDraft(field, value));
  const done = useRef(false);
  const numeric = ["number", "currency", "percent"].includes(field.type);
  const finish = (how: EditorExit) => {
    if (done.current) return;
    done.current = true;
    if (how !== "cancel") {
      let next: unknown = draft;
      if (numeric) {
        const n = parseNumberText(draft, false);
        next =
          draft.trim() === "" ? null : n === null ? value : field.type === "percent" ? n / 100 : n;
      }
      if (next !== (value ?? (numeric ? null : ""))) onCommit(next === "" ? null : next);
    }
    onExit(how);
  };
  return (
    <input
      autoFocus
      value={draft}
      onFocus={(e) => {
        if (initial === null) e.currentTarget.select();
        else e.currentTarget.setSelectionRange(draft.length, draft.length);
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => finish("stay")}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          finish(e.shiftKey ? "up" : "down");
        } else if (e.key === "Tab") {
          e.preventDefault();
          finish(e.shiftKey ? "left" : "right");
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish("cancel");
        }
      }}
      placeholder={numeric && field.type === "currency" ? formatNumberValue(field, 0) : undefined}
      aria-label={field.name}
      inputMode={numeric ? "decimal" : undefined}
      className={`absolute inset-0 z-[3] h-full w-full rounded-[2px] bg-[var(--bg-primary)] px-2 text-[14px] text-[var(--text-primary)] outline-none shadow-[inset_0_0_0_2px_var(--accent)] ${numeric ? "text-right tabular-nums" : ""}`}
    />
  );
}

function PopoverEditor({
  field,
  value,
  initial,
  onCommit,
  onExit,
}: {
  field: BaseField;
  value: unknown;
  initial: string | null;
  onCommit: (v: unknown) => void;
  onExit: (h: EditorExit) => void;
}) {
  const [current, setCurrent] = useState<unknown>(value);
  useEffect(() => setCurrent(value), [value]);
  const set = (v: unknown, close = false) => {
    setCurrent(v);
    onCommit(v);
    if (close) onExit("stay");
  };
  let body: React.ReactNode = null;
  switch (field.type) {
    case "single_select":
      body = (
        <SelectPicker
          field={field}
          value={current ? [String(current)] : []}
          onChange={(ids) => set(ids[0] ?? null, true)}
        />
      );
      break;
    case "multi_select":
      body = (
        <SelectPicker
          field={field}
          value={(current as string[]) ?? []}
          onChange={(ids) => set(ids)}
        />
      );
      break;
    case "user":
      body = (
        <UserPicker
          value={(current as string[]) ?? []}
          multiple={!!field.config.multiple}
          onChange={(ids) => set(ids, !field.config.multiple)}
        />
      );
      break;
    case "date":
      body = (
        <DatePicker
          field={field}
          value={(current as string) ?? null}
          onChange={(v) => set(v, !field.config.includeTime)}
        />
      );
      break;
    case "attachment":
      body = <AttachmentEditor value={(current as Attachment[]) ?? []} onChange={(v) => set(v)} />;
      break;
    case "link":
      body = (
        <LinkPicker field={field} value={(current as LinkRef[]) ?? []} onChange={(v) => set(v)} />
      );
      break;
    case "long_text":
      body = (
        <LongText
          value={(current as string) ?? ""}
          initial={initial}
          onCommit={(v) => onCommit(v)}
          onExit={onExit}
        />
      );
      break;
  }
  return (
    <Popover open onOpenChange={(open) => !open && onExit("stay")}>
      <PopoverAnchor className="absolute inset-0" />
      <PopoverContent
        align="start"
        sideOffset={-1}
        className="p-0"
        // Portaled content still bubbles React events to the cell's pointer handlers,
        // which would select a different cell instead of interacting with the picker.
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onExit("stay");
        }}
        onOpenAutoFocus={(e) => {
          if (field.type === "long_text") return;
          const input = (e.currentTarget as HTMLElement | null)?.querySelector("input");
          if (input) {
            e.preventDefault();
            input.focus();
          }
        }}
      >
        {body}
      </PopoverContent>
    </Popover>
  );
}

function LongText({
  value,
  initial,
  onCommit,
  onExit,
}: {
  value: string;
  initial: string | null;
  onCommit: (v: string | null) => void;
  onExit: (h: EditorExit) => void;
}) {
  const [draft, setDraft] = useState(initial ?? value);
  const done = useRef(false);
  const finish = (how: EditorExit) => {
    if (done.current) return;
    done.current = true;
    if (how !== "cancel" && draft !== value) onCommit(draft || null);
    onExit(how === "cancel" ? "stay" : how);
  };
  return (
    <textarea
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => finish("stay")}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          finish("cancel");
        }
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          finish("down");
        }
      }}
      data-bare
      aria-label="Long text"
      className="easel-scroll block h-[180px] w-[min(340px,calc(100vw-16px))] resize-none bg-transparent p-3 text-[14px] leading-[1.5] outline-none placeholder:text-[var(--text-tertiary)]"
      placeholder={`Write something… ${formatCombo("mod+enter")} to save`}
    />
  );
}
