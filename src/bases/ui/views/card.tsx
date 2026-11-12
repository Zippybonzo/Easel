"use client";

import { cn } from "@/lib/cn";
import { Icon } from "@/ui/icon";
import type { Attachment, BaseField, RecordDTO } from "../../types";
import { CellView, fileUrl } from "../cell-view";
import { useBase } from "../context";
import { FIELD_META } from "../meta";

export function RecordCard({
  record,
  primary,
  fields,
  cover,
  onOpen,
  draggable,
  onDragStart,
  onDragEnd,
  dragging,
  compact,
  color,
}: {
  record: RecordDTO;
  primary: BaseField | undefined;
  fields: BaseField[];
  cover?: BaseField | null;
  onOpen: () => void;
  draggable?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
  /** This card is the one being dragged: it stays in place, dimmed, until it is dropped. */
  dragging?: boolean;
  compact?: boolean;
  /** The colour the view gives this record, drawn as a bar down the card's leading edge. */
  color?: string | null;
}) {
  const { baseId } = useBase();
  const title = primary ? record.cells[primary.id] : null;
  const image = cover
    ? ((record.cells[cover.id] as Attachment[]) ?? []).find((a) => a.mime.startsWith("image/"))
    : null;
  return (
    <div
      role="button"
      tabIndex={0}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      className={cn(
        "easel-row-in relative flex shrink-0 cursor-pointer flex-col overflow-hidden bg-[var(--bg-primary)] text-left shadow-[var(--shadow-card)] transition-[box-shadow,opacity] hover:shadow-[var(--shadow-card-hover)]",
        dragging && "opacity-40",
        // Board cards sit in a padded column, so their corners are a step tighter.
        compact ? "rounded-[8px]" : "rounded-[12px]",
      )}
    >
      {color ? (
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 z-[1] w-[3px]"
          style={{ background: `var(--color-text-${color})` }}
        />
      ) : null}
      {cover ? (
        <div className="flex h-[140px] items-center justify-center overflow-hidden border-b border-[var(--border)] bg-[var(--bg-sidebar)]">
          {image ? (
            <img
              src={fileUrl(baseId, image.id, "medium")}
              alt=""
              loading="lazy"
              draggable={false}
              className="h-full w-full object-cover"
            />
          ) : (
            <Icon name="prop.files" size={16} className="text-[var(--text-quaternary)]" />
          )}
        </div>
      ) : null}
      <div className={cn("flex flex-col gap-1.5 p-2.5", compact && "gap-1 p-2")}>
        <div className="text-[14px] font-medium leading-5 [overflow-wrap:anywhere]">
          {title !== null && title !== undefined && title !== "" ? (
            primary ? (
              <CellView field={primary} value={title} wrap />
            ) : null
          ) : (
            <span className="text-[var(--text-tertiary)]">Unnamed record</span>
          )}
        </div>
        {fields.map((f) => {
          const v = record.cells[f.id];
          if (
            v === null ||
            v === undefined ||
            v === "" ||
            v === false ||
            (Array.isArray(v) && !v.length)
          )
            return null;
          return (
            <div
              key={f.id}
              className="flex min-h-5 min-w-0 items-center gap-1.5 text-[13px]"
              title={f.name}
            >
              <Icon
                name={FIELD_META[f.type].icon}
                size={14}
                className="shrink-0 text-[var(--text-tertiary)]"
              />
              <div className="min-w-0 flex-1">
                <CellView field={f} value={v} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
