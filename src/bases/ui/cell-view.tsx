"use client";

import { cn } from "@/lib/cn";
import { Avatar } from "@/ui/avatar";
import { Chip } from "@/ui/chip";
import { Check, FileText, Star } from "@/ui/icons";
import type { Attachment, BaseField, LinkRef } from "../types";
import {
  COMPUTED_DIGITS,
  formatDateValue,
  formatNumberValue,
  lookupItemText,
  valueToText,
} from "../values";
import { useBase } from "./context";

export const fileUrl = (baseId: string, id: string, variant?: string) =>
  `/api/bases/${baseId}/files/${id}${variant ? `?v=${variant}` : ""}`;

const NUMERIC_LOOKUPS = new Set(["number", "currency", "percent", "rating", "autonumber", "count"]);
const DATE_LOOKUPS = new Set(["date", "created_time", "modified_time"]);
/** Stands in for a lookup's target when the looked-up values are people. */
const USER_LIST = {
  id: "",
  tableId: "",
  name: "",
  type: "user",
  config: {},
  position: 0,
} as BaseField;

const isImage = (mime: string) => /^image\/(png|jpe?g|gif|webp|avif|svg\+xml)$/.test(mime);

export function Stars({
  value,
  max,
  onChange,
  size = 13,
}: { value: number; max: number; onChange?: (n: number) => void; size?: number }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5">
      {Array.from({ length: max }, (_, i) => (
        <button
          key={i}
          type="button"
          tabIndex={-1}
          disabled={!onChange}
          aria-label={`${i + 1} of ${max}`}
          onMouseDown={(e) => onChange && e.stopPropagation()}
          onClick={(e) => {
            if (!onChange) return;
            e.stopPropagation();
            onChange(value === i + 1 ? 0 : i + 1);
          }}
          className={cn(
            "easel-hover leading-none disabled:cursor-default",
            i < value ? "text-[var(--color-text-yellow)]" : "text-[var(--text-quaternary)]",
          )}
        >
          <Star size={size} className={i < value ? "fill-current" : undefined} />
        </button>
      ))}
    </span>
  );
}

/** The read-only rendering of a value, used by grid cells, cards and the record panel. */
export function CellView({
  field,
  value,
  wrap = false,
  onRate,
}: {
  field: BaseField;
  value: unknown;
  wrap?: boolean;
  onRate?: (n: number) => void;
}) {
  const { baseId, memberById, bundle } = useBase();
  const lineClass = wrap ? "whitespace-pre-wrap break-words" : "truncate";
  if (value === null || value === undefined || (Array.isArray(value) && !value.length)) {
    if (field.type === "rating")
      return <Stars value={0} max={field.config.max ?? 5} onChange={onRate} />;
    return null;
  }
  switch (field.type) {
    case "checkbox":
      return value ? (
        <span className="flex h-4 w-4 items-center justify-center rounded-[3px] bg-[var(--accent-fill)] text-white">
          <Check size={12} strokeWidth={3} />
        </span>
      ) : (
        <span className="block h-4 w-4 rounded-[3px] border border-[var(--border-strong)]" />
      );
    case "number":
    case "currency":
    case "percent":
    case "autonumber":
    case "count":
      return (
        <span className={cn("block text-right tabular-nums", lineClass)}>
          {formatNumberValue(field, value as number)}
        </span>
      );
    case "rating":
      return <Stars value={Number(value)} max={field.config.max ?? 5} onChange={onRate} />;
    case "rollup":
      return (
        <span
          className={cn("block tabular-nums", typeof value === "number" && "text-right", lineClass)}
        >
          {typeof value === "number"
            ? formatNumberValue({ ...field, type: "number" }, value, COMPUTED_DIGITS)
            : String(value)}
        </span>
      );
    case "single_select": {
      const option = field.config.options?.find((o) => o.id === value);
      return option ? <Chip color={option.color}>{option.name}</Chip> : null;
    }
    case "multi_select":
      return (
        <span className={cn("flex gap-1", wrap ? "flex-wrap" : "overflow-hidden")}>
          {(value as string[]).map((id) => {
            const option = field.config.options?.find((o) => o.id === id);
            return option ? (
              <Chip key={id} color={option.color} className="shrink-0">
                {option.name}
              </Chip>
            ) : null;
          })}
        </span>
      );
    case "date":
    case "created_time":
    case "modified_time":
      return (
        <span className={cn("tabular-nums", lineClass)}>
          {formatDateValue(field, String(value))}
        </span>
      );
    case "url":
      return (
        <a
          href={String(value)}
          target="_blank"
          rel="noreferrer noopener"
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "text-[var(--text-primary)] underline decoration-[var(--border-strong)] underline-offset-2 hover:decoration-current",
            lineClass,
          )}
        >
          {String(value).replace(/^https?:\/\//, "")}
        </a>
      );
    case "email":
      return (
        <a
          href={`mailto:${String(value)}`}
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "underline decoration-[var(--border-strong)] underline-offset-2 hover:decoration-current",
            lineClass,
          )}
        >
          {String(value)}
        </a>
      );
    case "user":
    case "created_by":
    case "modified_by": {
      const ids = Array.isArray(value) ? (value as string[]) : [String(value)];
      return (
        <span className={cn("flex items-center gap-2", wrap ? "flex-wrap" : "overflow-hidden")}>
          {ids.map((id) => {
            const m = memberById.get(id);
            return (
              <span key={id} className="inline-flex shrink-0 items-center gap-1.5">
                <Avatar name={m?.name ?? "?"} src={m?.avatarUrl} userId={id} size={20} />
                <span className="truncate">{m?.name ?? "Unknown"}</span>
              </span>
            );
          })}
        </span>
      );
    }
    case "attachment":
      return (
        <span className={cn("flex items-center gap-1", wrap ? "flex-wrap" : "overflow-hidden")}>
          {(value as Attachment[]).map((a) =>
            isImage(a.mime) ? (
              <img
                key={a.id}
                src={fileUrl(baseId, a.id, "thumb")}
                alt={a.name}
                title={a.name}
                loading="lazy"
                className="h-[22px] w-[22px] shrink-0 rounded-[3px] object-cover shadow-[0_0_0_1px_var(--border)]"
              />
            ) : (
              <span
                key={a.id}
                title={a.name}
                className="inline-flex h-[20px] max-w-[140px] shrink-0 items-center gap-1 rounded-[4px] bg-[var(--bg-hover)] px-1.5 text-[12px]"
              >
                <FileText size={14} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
                <span className="truncate">{a.name}</span>
              </span>
            ),
          )}
        </span>
      );
    case "link":
      return (
        <span className={cn("flex gap-1", wrap ? "flex-wrap" : "overflow-hidden")}>
          {(value as LinkRef[]).map((l) => (
            <span
              key={l.id}
              className="inline-flex h-[20px] max-w-[200px] shrink-0 items-center rounded-[4px] bg-[var(--accent-bg)] px-1.5 text-[12px] text-[var(--accent-text)]"
            >
              <span className="truncate">{l.label || `Record ${l.id}`}</span>
            </span>
          ))}
        </span>
      );
    case "lookup": {
      // A lookup holds the linked records' stored values; they read as the field they come
      // from would show them, not as option or member ids.
      const target = bundle.fields.find((f) => f.id === field.config.fieldId);
      const values = value as unknown[];
      if (target?.type === "single_select" || target?.type === "multi_select")
        return (
          <span className={cn("flex gap-1", wrap ? "flex-wrap" : "overflow-hidden")}>
            {values.map((id, i) => {
              const option = target.config.options?.find((o) => o.id === id);
              return option ? (
                <Chip key={`${String(id)}${i}`} color={option.color} className="shrink-0">
                  {option.name}
                </Chip>
              ) : null;
            })}
          </span>
        );
      if (
        target &&
        (target.type === "user" ||
          target.type === "created_by" ||
          target.type === "modified_by" ||
          target.type === "attachment" ||
          target.type === "link")
      )
        return (
          <CellView
            field={target.type === "attachment" || target.type === "link" ? target : USER_LIST}
            value={[...new Set(values)]}
            wrap={wrap}
          />
        );
      return (
        <span
          className={cn(
            "block",
            target && NUMERIC_LOOKUPS.has(target.type) && "tabular-nums",
            lineClass,
          )}
        >
          {values
            .map((v) => {
              if (!target) return v === true ? "✓" : String(v);
              if (target.type === "checkbox") return v === true || v === 1 ? "✓" : "–";
              if (NUMERIC_LOOKUPS.has(target.type) && typeof v === "number")
                return formatNumberValue(
                  target.type === "rating" ? { ...target, type: "number" } : target,
                  v,
                );
              if (DATE_LOOKUPS.has(target.type)) return formatDateValue(target, String(v));
              return lookupItemText(target, v);
            })
            .join(", ")}
        </span>
      );
    }
    case "formula": {
      if (value && typeof value === "object" && "error" in (value as object))
        return (
          <span
            className="text-[12px] font-medium text-[var(--danger-text)]"
            title="This formula could not be computed"
          >
            #ERROR
          </span>
        );
      if (typeof value === "number")
        return (
          <span className={cn("block text-right tabular-nums", lineClass)}>
            {formatNumberValue({ ...field, type: "number" }, value, COMPUTED_DIGITS)}
          </span>
        );
      if (typeof value === "boolean") return <span>{value ? "true" : "false"}</span>;
      return (
        <span className={cn("block", lineClass)}>
          {Array.isArray(value) ? value.join(", ") : String(value)}
        </span>
      );
    }
    default:
      return <span className={cn("block", lineClass)}>{valueToText(field, value)}</span>;
  }
}
