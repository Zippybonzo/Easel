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
  compact,
}: {
  record: RecordDTO;
  primary: BaseField | undefined;
  fields: BaseField[];
  cover?: BaseField | null;
  onOpen: () => void;
  draggable?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  compact?: boolean;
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
      onClick={onOpen}
      onKeyDown={(e) => e.key === "Enter" && onOpen()}
      className="easel-row-in group flex cursor-pointer flex-col overflow-hidden rounded-[10px] bg-[var(--bg-primary)] text-left shadow-[var(--shadow-card)] transition-shadow hover:shadow-[var(--shadow-card-hover)]"
    >
      {cover ? (
        <div className="flex h-[140px] items-center justify-center overflow-hidden border-b border-[var(--border)] bg-[var(--bg-sidebar)]">
          {image ? (
            <img
              src={fileUrl(baseId, image.id, "medium")}
              alt=""
              className="h-full w-full object-cover"
            />
          ) : (
            <Icon name="prop.files" size={22} className="text-[var(--text-quaternary)]" />
          )}
        </div>
      ) : null}
      <div className={cn("flex flex-col gap-1.5 p-2.5", compact && "gap-1 p-2")}>
        <div className="text-[14px] font-medium [overflow-wrap:anywhere]">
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
              className="flex min-w-0 items-center gap-1.5 text-[13px]"
              title={f.name}
            >
              <Icon
                name={FIELD_META[f.type].icon}
                size={12}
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
