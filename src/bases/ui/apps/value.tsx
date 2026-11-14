"use client";

import { cn } from "@/lib/cn";
import { Chip } from "@/ui/chip";
import { Check, Paperclip, Star } from "@/ui/icons";
import { type PublicField, asBaseField, safeUrl } from "../../apps";
import { COMPUTED_DIGITS, formatDateValue, formatNumberValue } from "../../values";

const isBlank = (value: unknown) =>
  value === null ||
  value === undefined ||
  value === "" ||
  (Array.isArray(value) && value.length === 0);

/** A person's name with their initial, the way an app shows people (it never has their id). */
function Person({ name }: { name: string }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5">
      <span
        aria-hidden
        className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-[var(--bg-active)] text-[10px] font-medium uppercase text-[var(--text-secondary)]"
      >
        {name.trim()[0] ?? "?"}
      </span>
      <span className="truncate">{name}</span>
    </span>
  );
}

const linkClass =
  "easel-hover text-[var(--text-primary)] underline decoration-[var(--border-strong)] underline-offset-2 hover:decoration-[var(--text-secondary)]";

/** A value as an app shows it: what `publicRecord` on the server hands out for the field. */
export function ValueView({
  field,
  value,
  wrap = false,
}: { field: PublicField; value: unknown; wrap?: boolean }) {
  const line = wrap ? "whitespace-pre-wrap [overflow-wrap:anywhere]" : "block truncate";
  if (isBlank(value)) {
    if (field.type === "checkbox")
      return <span className="block h-4 w-4 rounded-[3px] border border-[var(--border-strong)]" />;
    return wrap ? <span className="text-[var(--text-tertiary)]">Empty</span> : null;
  }
  const base = asBaseField(field);
  const list = (items: React.ReactNode[]) => (
    <span className={cn("flex min-w-0 gap-1", wrap ? "flex-wrap" : "overflow-hidden")}>
      {items}
    </span>
  );
  switch (field.type) {
    case "checkbox":
      return value ? (
        <span className="flex h-4 w-4 items-center justify-center rounded-[3px] bg-[var(--accent-fill)] text-white">
          <Check size={12} strokeWidth={3} aria-label="Yes" />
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
        <span className={cn("tabular-nums", line)}>{formatNumberValue(base, Number(value))}</span>
      );
    case "rollup":
      return (
        <span className={cn("tabular-nums", line)}>
          {typeof value === "number"
            ? formatNumberValue({ ...base, type: "number" }, value, COMPUTED_DIGITS)
            : String(value)}
        </span>
      );
    case "rating": {
      const max = field.config.max ?? 5;
      const n = Number(value) || 0;
      return (
        <span className="inline-flex items-center gap-0.5" aria-label={`${n} of ${max}`}>
          {Array.from({ length: max }, (_, i) => (
            <Star
              key={i}
              size={13}
              aria-hidden
              className={
                i < n
                  ? "fill-current text-[var(--color-text-yellow)]"
                  : "text-[var(--text-quaternary)]"
              }
            />
          ))}
        </span>
      );
    }
    case "single_select": {
      const option = field.config.options?.find((o) => o.id === value);
      return option ? <Chip color={option.color}>{option.name}</Chip> : null;
    }
    case "multi_select":
      return list(
        (value as string[])
          .map((id) => field.config.options?.find((o) => o.id === id))
          .filter((o): o is NonNullable<typeof o> => !!o)
          .map((o) => (
            <Chip key={o.id} color={o.color}>
              {o.name}
            </Chip>
          )),
      );
    case "date":
    case "created_time":
    case "modified_time":
      return <span className={line}>{formatDateValue(base, String(value))}</span>;
    case "user":
      return list(
        (value as string[]).map((name, i) => <Person key={`${name}-${i}`} name={name} />),
      );
    case "created_by":
    case "modified_by":
      return <Person name={String(value)} />;
    case "link":
    case "lookup":
      return <span className={line}>{(value as string[]).join(", ")}</span>;
    case "attachment":
      return list(
        (value as { name: string }[]).map((a, i) => (
          <span
            key={`${a.name}-${i}`}
            className="inline-flex max-w-full items-center gap-1 rounded-[4px] bg-[var(--bg-hover)] px-1.5 text-[12px] leading-5"
          >
            <Paperclip size={12} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
            <span className="truncate">{a.name}</span>
          </span>
        )),
      );
    case "url": {
      const href = safeUrl(value);
      return href ? (
        <a
          href={href}
          target="_blank"
          rel="noreferrer noopener"
          onClick={(e) => e.stopPropagation()}
          className={cn(linkClass, line)}
        >
          {String(value).replace(/^https?:\/\//, "")}
        </a>
      ) : (
        <span className={line}>{String(value)}</span>
      );
    }
    case "email":
      return (
        <a
          href={`mailto:${String(value)}`}
          onClick={(e) => e.stopPropagation()}
          className={cn(linkClass, line)}
        >
          {String(value)}
        </a>
      );
    case "phone":
      return (
        <a
          href={`tel:${String(value).replace(/[^+\d]/g, "")}`}
          onClick={(e) => e.stopPropagation()}
          className={cn(linkClass, line)}
        >
          {String(value)}
        </a>
      );
    case "formula":
      if (typeof value === "number")
        return (
          <span className={cn("tabular-nums", line)}>
            {formatNumberValue({ ...base, type: "number" }, value, COMPUTED_DIGITS)}
          </span>
        );
      if (typeof value === "boolean") return <span className={line}>{value ? "Yes" : "No"}</span>;
      if (field.config.resultKind === "date")
        return <span className={line}>{formatDateValue(null, String(value))}</span>;
      return <span className={line}>{String(value)}</span>;
    default:
      return <span className={line}>{String(value)}</span>;
  }
}

/** A value as plain text, for a record's title. */
export function valueText(field: PublicField | null | undefined, value: unknown): string {
  if (!field || isBlank(value)) return "";
  if (Array.isArray(value))
    return value
      .map((v) =>
        typeof v === "object" && v ? String((v as { name?: unknown }).name ?? "") : String(v),
      )
      .join(", ");
  if (field.type === "single_select")
    return field.config.options?.find((o) => o.id === value)?.name ?? "";
  if (field.type === "date") return formatDateValue(asBaseField(field), String(value));
  if (typeof value === "number") return formatNumberValue(asBaseField(field), value);
  return String(value);
}
