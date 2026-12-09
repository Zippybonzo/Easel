"use client";

import { cn } from "@/lib/cn";
import { apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { inlineToPlain, plainToInline } from "@/lib/rich-text";
import { fileSrc, uploadFile } from "@/lib/upload";
import { Avatar } from "@/ui/avatar";
import { Chip } from "@/ui/chip";
import {
  Calendar,
  DateField,
  type DateOrder,
  formatDateInput,
  formatTimeInput,
  isoFrom,
  parseTimeInput,
  partsOf,
  useCalendarMonth,
} from "@/ui/date-picker";
import { Check, File as FileIcon, Loader2, Lock, MapPin, Pencil, Plus, X } from "@/ui/icons";
import { Checkbox, Input, Switch, Select as UiSelect } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { VerificationCell } from "@/ui/wiki/verification-cell";
import { type ReactNode, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { useCellAi } from "../ai-activity";
import { type Day, describeDay, parseDayAfter } from "../date-input";
import { wrapsInPage } from "../lines";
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
import { nextOptionColor } from "../views/table/new-row";
import { DatabaseContext, useDatabase } from "./context";
import { DayHint } from "./day-hint";
import { NUMBER_FORMAT_NAMES, rankPeople, typedNumberFormat } from "./suggest";
import { SuggestedCell } from "./suggestions";

export type CellProps = {
  property: PropertyDTO;
  row: RowDTO;
  value: any;
  readOnly?: boolean;
  variant?: "cell" | "field" | "card";
  onChange: (value: unknown) => void;
  /** A page's property list showing every value in full ("Show in full"), whatever the setting. */
  wrapAll?: boolean;
};

/**
 * A cell as the viewer may use it: read-only on a row restricted to other people (unless they're
 * suggesting), their own suggested value while they suggest, and with a chip when anyone has
 * suggested a change to it (docs/suggestions.md).
 */
export function PropertyCell(props: CellProps) {
  const ctx = useContext(DatabaseContext);
  const ai = useCellAi(ctx?.database.pageId, props.row.id, props.property.id);
  if (ai === "pending")
    return (
      <span className="ai-cell-pending" aria-label="Filling with AI" role="status">
        <span style={{ width: "62%" }} />
      </span>
    );
  const cell = <PropertyCellSettled {...props} />;
  if (ai === null) return cell;
  return (
    <span
      className="ai-cell-reveal flex min-w-0 flex-1 items-center"
      style={{ "--ai-step": ai } as Record<string, number>}
    >
      {cell}
    </span>
  );
}

function PropertyCellSettled(props: CellProps) {
  const ctx = useContext(DatabaseContext);
  const restricted = props.row.restricted;
  const locked = !!restricted && !restricted.member && restricted.mode === "comment";
  let shown = locked && !ctx?.suggesting ? { ...props, readOnly: true } : props;
  const list = ctx?.suggestions?.byCell.get(`${props.row.id}:${props.property.id}`);
  const mine = ctx?.suggesting ? list?.find((s) => s.author.id === ctx.currentUserId) : undefined;
  if (mine) shown = { ...shown, value: mine.after };
  const body = <PropertyCellBody {...shown} />;
  if (!list?.length) return body;
  return (
    <SuggestedCell
      list={list}
      property={props.property}
      row={props.row}
      render={(value) => (
        <PropertyCellBody {...props} value={value} readOnly variant="card" onChange={() => {}} />
      )}
    >
      {body}
    </SuggestedCell>
  );
}

/** A cell without the suggestion and restriction layer, for a caller that draws its own. */
export function PropertyCellBody(props: CellProps) {
  const { property } = props;
  // Cards are buttons themselves, so a read-only card value is drawn without controls.
  if (props.variant === "card" && props.readOnly) {
    const still = cardValue(props);
    if (still !== undefined) return still;
  }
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

const emptyValue = <span className="text-[var(--text-tertiary)]">Empty</span>;

/** A checkbox's look, without the control: for read-only cards, which are buttons already. */
function CheckMark({ checked }: { checked: boolean }) {
  return (
    <span
      role="img"
      aria-label={checked ? "Checked" : "Not checked"}
      data-state={checked ? "checked" : "unchecked"}
      className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border border-[var(--border-strong)] opacity-40 data-[state=checked]:border-[var(--accent)] data-[state=checked]:bg-[var(--accent)]"
    >
      {checked ? <Check size={12} strokeWidth={3} className="text-white" /> : null}
    </span>
  );
}

/**
 * Read-only card values as plain text and chips, looking as the editable cells do, with no
 * input, link or button inside: board, gallery and list cards are buttons themselves, and
 * nested controls there are invalid. `undefined` means the usual cell already draws nothing
 * interactive for this type.
 */
function cardValue({ property, row, value }: CellProps): ReactNode | undefined {
  const config = property.config as any;
  switch (property.type) {
    case "title":
      return (
        <span className={cn(cellBase, "gap-1")}>
          <span data-title-icon="" className="flex shrink-0">
            <PageIcon icon={row.icon} size={16} />
          </span>
          <span className="truncate font-medium">
            {inlineToPlain(value) || row.title || "Untitled"}
          </span>
        </span>
      );
    case "text": {
      const text = inlineToPlain(value);
      return (
        <span className={cellBase}>
          {text ? <span className="truncate">{text}</span> : emptyValue}
        </span>
      );
    }
    case "number":
      if (typeof value !== "number") return <span className={cellBase}>{emptyValue}</span>;
      if (config?.showAs === "bar" || config?.showAs === "ring")
        return (
          <span className={cn(cellBase, "gap-2")}>
            <NumberMeter value={value} config={config} />
            <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-secondary)]">
              {formatNumber(value, config)}
            </span>
          </span>
        );
      return (
        <span className={cn(cellBase, "tabular-nums")}>
          <span className="truncate">{formatNumber(value, config ?? {})}</span>
        </span>
      );
    case "select":
    case "status":
    case "multi_select": {
      const ids: string[] = Array.isArray(value) ? value : value ? [value] : [];
      return (
        <span className={cn(cellBase, "flex-wrap")}>
          {ids.length
            ? ids.map((id) => {
                const option = property.options?.find((o) => o.id === id);
                return (
                  <Chip
                    key={id}
                    color={option?.color ?? "default"}
                    variant={property.type === "status" ? "status" : "tag"}
                  >
                    {option?.name ?? "Unknown"}
                  </Chip>
                );
              })
            : emptyValue}
        </span>
      );
    }
    case "date":
      return (
        <span className={cellBase}>
          {value?.start ? (
            <span className="truncate">{formatDateValue(value, config)}</span>
          ) : (
            emptyValue
          )}
        </span>
      );
    case "checkbox":
      return (
        <span className={cellBase}>
          <CheckMark checked={!!value} />
        </span>
      );
    case "url":
    case "email":
    case "phone": {
      const text = String(value ?? "").trim();
      if (!text) return <span className={cellBase}>{emptyValue}</span>;
      const shown =
        property.type === "url" && config?.showFullUrl === false ? hostnameOf(text) : text;
      return (
        <span className={cellBase}>
          <span className="truncate underline decoration-[var(--text-quaternary)] underline-offset-2">
            {shown}
          </span>
        </span>
      );
    }
    case "files":
      return <CardFiles ids={(value as string[]) ?? []} />;
    case "button":
      return (
        <span className="relative inline-flex h-6 w-fit max-w-full shrink-0 items-center rounded-[6px] border border-[var(--border-strong)] px-2 text-[12px] font-medium">
          <span className="truncate">{config?.label ?? "Click"}</span>
        </span>
      );
    case "formula":
    case "rollup":
      if (config?.resultType === "boolean" || typeof value === "boolean")
        return (
          <span className={cellBase}>
            <CheckMark checked={!!value} />
          </span>
        );
      return undefined;
    default:
      return undefined;
  }
}

function CardFiles({ ids }: { ids: string[] }) {
  const { fileRefs } = useDatabase();
  return (
    <span className={cn(cellBase, "flex-wrap")}>
      {ids.map((id) => {
        const file = fileRefs.get(id);
        return (
          <span key={id} className="flex items-center gap-1">
            {file?.mime.startsWith("image/") ? (
              <img
                src={fileSrc(id, "thumb")}
                alt=""
                loading="lazy"
                decoding="async"
                className="h-5 w-5 shrink-0 rounded-[3px] object-cover"
              />
            ) : (
              <FileIcon size={14} className="shrink-0 text-[var(--text-secondary)]" />
            )}
            <span className="max-w-[120px] truncate text-[12px]" title={file?.name}>
              {file?.name ?? "File"}
            </span>
          </span>
        );
      })}
    </span>
  );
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

// Rows inside the cell pickers share the menu row's metrics.
const pickerRowClass =
  "easel-hover flex min-h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)] data-[active]:bg-[var(--bg-hover)]";

const pickerEmptyClass = "px-2 py-1.5 text-[13px] leading-[18px] text-[var(--text-secondary)]";

const cellEditClass =
  "easel-hover ml-auto flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 [@media(pointer:coarse)]:opacity-100";

/**
 * Whether a value in a page's property list (or the peek) takes more than one line: always,
 * never, or by itself once it is long, as the property's Lines setting says (`@/database/lines`).
 */
export const isMultilineField = (
  property: PropertyDTO,
  variant: CellProps["variant"] | undefined,
  text: string | null | undefined,
  wrapAll?: boolean,
) => variant === "field" && (!!wrapAll || wrapsInPage(property, text));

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
  const cancel = useRef(false);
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
      onBlur={() => {
        if (cancel.current) {
          cancel.current = false;
          return;
        }
        if (draft !== value) onCommit(draft);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
        // Escape drops the draft and leaves the field without committing it.
        cancel.current = true;
        setDraft(value);
        e.currentTarget.blur();
      }}
    />
  );
}

function TitleCell({ property, value, row, readOnly, onChange, variant, wrapAll }: CellProps) {
  const { openRow, suggestions } = useDatabase();
  const removing = suggestions?.removing.get(row.id);
  const multiline = isMultilineField(property, variant, inlineToPlain(value) || row.title, wrapAll);
  const [draft, setDraft] = useState(inlineToPlain(value) || row.title);
  const cancel = useRef(false);
  useEffect(() => setDraft(inlineToPlain(value) || row.title), [value, row.title]);
  // A title is one line of words: runs of spaces and line breaks become one space.
  const commitTitle = (text: string) => {
    const next = text.replace(/\s+/g, " ").trim();
    if (next !== (inlineToPlain(value) || row.title)) onChange(plainToInline(next));
  };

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
          onCommit={commitTitle}
          className="flex-1 font-medium"
        />
      ) : (
        <input
          data-bare
          className={cn(
            cellBase,
            "flex-1 bg-transparent font-medium",
            removing && "suggest-row-removing",
          )}
          value={draft}
          readOnly={readOnly}
          placeholder="Untitled"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            if (cancel.current) {
              cancel.current = false;
              return;
            }
            commitTitle(draft);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter") {
              e.currentTarget.blur();
              openRow(row.id);
            } else if (e.key === "Escape") {
              cancel.current = true;
              setDraft(inlineToPlain(value) || row.title);
              e.currentTarget.blur();
            }
          }}
        />
      )}
      {row.restricted ? <RestrictedMark restricted={row.restricted} /> : null}
      {removing ? (
        <Tooltip label={`${removing[0]!.author.name} suggested removing this row`}>
          <span className="shrink-0 text-[11px] font-medium text-[var(--suggest-del)]">
            Removing
          </span>
        </Tooltip>
      ) : null}
    </div>
  );
}

/** The lock on a row restricted to the people added to it. */
function RestrictedMark({ restricted }: { restricted: NonNullable<RowDTO["restricted"]> }) {
  const label = restricted.member
    ? restricted.mode === "hidden"
      ? `Only ${restricted.people === 1 ? "you" : `${restricted.people} people`} can see this row`
      : `Only ${restricted.people === 1 ? "you" : `${restricted.people} people`} can edit this row`
    : "Only the people added to this row can edit it. You can suggest changes";
  return (
    <Tooltip label={label}>
      <span
        className="flex shrink-0 text-[var(--text-tertiary)]"
        aria-label={label}
        data-restricted={restricted.mode}
      >
        <Lock size={12} />
      </span>
    </Tooltip>
  );
}

function TextCell({ property, value, readOnly, onChange, variant, wrapAll }: CellProps) {
  const [draft, setDraft] = useState(inlineToPlain(value));
  const cancel = useRef(false);
  useEffect(() => setDraft(inlineToPlain(value)), [value]);
  if (isMultilineField(property, variant, inlineToPlain(value), wrapAll))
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
        if (cancel.current) {
          cancel.current = false;
          return;
        }
        if (draft !== inlineToPlain(value)) onChange(plainToInline(draft));
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape") {
          cancel.current = true;
          setDraft(inlineToPlain(value));
          e.currentTarget.blur();
        }
      }}
    />
  );
}

function SimpleTextCell({
  property,
  value,
  readOnly,
  onChange,
  variant,
  wrapAll,
  type,
}: CellProps & { type: "email" | "tel" }) {
  const [draft, setDraft] = useState(String(value ?? ""));
  const [editing, setEditing] = useState(false);
  // Set by Escape, so the blur it causes drops the draft instead of committing it.
  const cancel = useRef(false);
  useEffect(() => setDraft(String(value ?? "")), [value]);
  // Addresses and numbers are never long enough to wrap by themselves; only "Multiple lines".
  if (isMultilineField(property, variant, null, wrapAll))
    return <AutoTextarea value={String(value ?? "")} readOnly={readOnly} onCommit={onChange} />;

  if (!editing && value) {
    const text = String(value).trim();
    const href = safeHref(text, type === "email" ? "email" : "phone");
    const label = "truncate underline decoration-[var(--text-quaternary)] underline-offset-2";
    return (
      <span className={cn(cellBase, "group/link")}>
        {href ? (
          <a href={href} className={label}>
            {text}
          </a>
        ) : (
          <span className="truncate">{text}</span>
        )}
        {!readOnly ? (
          <button
            type="button"
            className={cn(
              cellEditClass,
              "group-hover/link:opacity-100 group-focus-within/link:opacity-100",
            )}
            onClick={() => setEditing(true)}
            aria-label={type === "email" ? "Edit email" : "Edit phone number"}
          >
            <Pencil size={14} />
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
        if (cancel.current) {
          cancel.current = false;
          return;
        }
        if (draft !== String(value ?? "")) onChange(draft);
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape") {
          cancel.current = true;
          setDraft(String(value ?? ""));
          e.currentTarget.blur();
        }
      }}
    />
  );
}

export function NumberMeter({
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

function NumberCell({ property, row, value, readOnly, onChange }: CellProps) {
  // Optional: read-only previews draw number cells outside any database.
  const database = useContext(DatabaseContext);
  const { toast } = useToast();
  const config = property.config as any;
  // What editing starts from: the stored number, or "45%" for a percent column, so leaving
  // the cell untouched can never rescale it.
  const draftOf = (v: unknown) =>
    typeof v !== "number"
      ? ""
      : config.format === "percent"
        ? `${Number.parseFloat((v * 100).toPrecision(12))}%`
        : String(v);
  const [draft, setDraft] = useState(draftOf(value));
  const [editing, setEditing] = useState(false);
  // Set by Escape, so the blur it causes drops the draft instead of committing it.
  const cancel = useRef(false);
  useEffect(() => {
    if (!editing) setDraft(draftOf(value));
  }, [value, editing, config.format]);

  // What a collaborator may have changed since this render, for the checks that run later.
  const latestFormat = useRef<string>(config.format ?? "number");
  latestFormat.current = config.format ?? "number";

  // The first value typed into an untouched column says how the column shows numbers: "45%"
  // makes it a percent column, "$12" a dollar one, so "45%" never comes back as 0.45. Only
  // when the view holds every row, so a filtered view never reformats numbers it cannot see.
  const adoptFormat = async (text: string) => {
    const format = typedNumberFormat(text);
    const rows = database?.loadedRows?.();
    if (!format || !rows || !database || !database.rowsComplete?.()) return;
    if ((config.format ?? "number") !== "number" || (config.showAs ?? "number") !== "number")
      return;
    if (!rows.some((r) => r.id === row.id)) return;
    if (rows.some((r) => r.id !== row.id && typeof r.values[property.id] === "number")) return;
    const { refresh } = database;
    try {
      await apiPatch(`/api/properties/${property.id}`, { config: { format } });
    } catch {
      return;
    }
    refresh();
    toast(`Showing as ${NUMBER_FORMAT_NAMES[format] ?? "number"}`, {
      action: {
        label: "Undo",
        onClick: async () => {
          // Someone chose another format since: leave theirs alone.
          if (latestFormat.current !== format) return;
          try {
            await apiPatch(`/api/properties/${property.id}`, { config: { format: "number" } });
            refresh();
          } catch (e) {
            toast((e as Error).message || "Could not change the number format", {
              tone: "error",
            });
          }
        },
      },
    });
  };
  if (
    !editing &&
    (config.showAs === "bar" || config.showAs === "ring") &&
    typeof value === "number"
  )
    return (
      <button
        type="button"
        className="flex w-full items-center gap-2 text-left"
        onClick={() => !readOnly && setEditing(true)}
      >
        <NumberMeter value={value} config={config} />
        <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-secondary)]">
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
        if (cancel.current) {
          cancel.current = false;
          return;
        }
        if (draft === draftOf(value)) return;
        const parsed = propertyType("number").parse(draft, config);
        // Text that is not a number is not saved: the cell keeps its value and says why.
        if (parsed === undefined) {
          toast(`“${draft.trim()}” isn’t a number`, { tone: "error" });
          return;
        }
        // A percent column reads "45" as 45%, the way "45%" is, not as 4,500%.
        const said =
          config.format === "percent" && typeof parsed === "number" && !draft.includes("%")
            ? parsed / 100
            : parsed;
        const next = said ?? null;
        if (next === (value ?? null)) return;
        onChange(next);
        if (next !== null && typeof value !== "number") void adoptFormat(draft);
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape") {
          cancel.current = true;
          setDraft(draftOf(value));
          e.currentTarget.blur();
        }
      }}
    />
  );
}

// Matches optionKey in property-config.tsx: case, outer spaces and runs of spaces don't count.
const optionKey = (name: string) => name.replace(/\s+/g, " ").trim().toLowerCase();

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
  // The highlighted row: the best match while typing, moved with the arrow keys.
  const [active, setActive] = useState(0);
  const navigated = useRef(false);
  const listId = useId();
  const listRef = useRef<HTMLDivElement | null>(null);
  const chipVariant = property.type === "status" ? "status" : "tag";
  const selected = multiple ? ((value as string[]) ?? []) : value ? [value as string] : [];
  const options = property.options ?? [];
  // Same comparison as optionKey in property-config.tsx, so " to  DO " finds "To do".
  const needle = optionKey(query);
  const filtered = options.filter((o) => optionKey(o.name).includes(needle));
  const exact = options.find((o) => optionKey(o.name) === needle && needle !== "");

  const create = async () => {
    const name = query.trim();
    if (!name) return;
    try {
      await apiPost(`/api/properties/${property.id}/options`, {
        name,
        color: nextOptionColor(options),
      });
    } catch (e) {
      toast((e as Error).message || "Could not create the option", { tone: "error" });
      return;
    }
    onChange(multiple ? [...selected, `new:${name}`] : `new:${name}`);
    setQuery("");
    if (!multiple) setOpen(false);
    refresh();
  };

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
  // Display order, so the arrows and Enter follow what is on screen.
  const flat = grouped.flatMap((g) => g.options);
  const canCreate = !!query.trim() && !exact;
  const count = flat.length + (canCreate ? 1 : 0);
  const optionId = (i: number) => `${listId}-${i}`;

  // Typing highlights the exact match, else the first option that contains the text (as Notion
  // does), and Create only when no option matches, so Enter makes the option you typed rather
  // than a duplicate. Nothing typed highlights the first.
  useEffect(() => {
    navigated.current = false;
    setActive(
      exact ? Math.max(0, flat.indexOf(exact)) : flat.length > 0 ? 0 : canCreate ? flat.length : 0,
    );
  }, [query]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[id="${CSS.escape(optionId(active))}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const pickActive = () => {
    const option = flat[active];
    if (option) {
      toggle(option.id);
      setQuery("");
    } else if (canCreate) void create();
  };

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
            role="combobox"
            aria-label="Search options"
            aria-expanded
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={
              count && (query.trim() || navigated.current) ? optionId(active) : undefined
            }
            placeholder={options.length ? "Search for an option…" : "Type to create an option…"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if ((e.key === "ArrowDown" || e.key === "ArrowUp") && count) {
                e.preventDefault();
                navigated.current = true;
                setActive((i) => (i + (e.key === "ArrowDown" ? 1 : count - 1)) % count);
                return;
              }
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key !== "Enter" || (!query.trim() && !navigated.current)) return;
              e.preventDefault();
              pickActive();
            }}
          />
        </div>
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={property.name}
          aria-multiselectable={multiple || undefined}
          className="max-h-[280px] overflow-y-auto easel-scroll p-1"
        >
          {grouped.map((group) =>
            group.options.length ? (
              <div key={group.group}>
                {group.label ? (
                  <div className="flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-secondary)]">
                    {group.label}
                  </div>
                ) : null}
                {group.options.map((option) => (
                  <button
                    type="button"
                    key={option.id}
                    id={optionId(flat.indexOf(option))}
                    role="option"
                    tabIndex={-1}
                    aria-selected={selected.includes(option.id)}
                    data-active={
                      (query.trim() || navigated.current) && flat.indexOf(option) === active
                        ? ""
                        : undefined
                    }
                    className={pickerRowClass}
                    onClick={() => toggle(option.id)}
                    onMouseMove={() => setActive(flat.indexOf(option))}
                  >
                    <Chip color={option.color} variant={chipVariant}>
                      {option.name}
                    </Chip>
                    {selected.includes(option.id) ? (
                      <Check size={14} className="ml-auto shrink-0 text-[var(--text-secondary)]" />
                    ) : null}
                  </button>
                ))}
              </div>
            ) : null,
          )}
          {canCreate ? (
            <button
              type="button"
              id={optionId(flat.length)}
              role="option"
              tabIndex={-1}
              aria-selected={false}
              data-active={active === flat.length ? "" : undefined}
              className={pickerRowClass}
              onClick={() => void create()}
              onMouseMove={() => setActive(flat.length)}
            >
              <Plus size={15} className="shrink-0 text-[var(--text-secondary)]" />
              <span className="shrink-0 text-[var(--text-secondary)]">Create</span>
              <Chip color={nextOptionColor(options)} variant={chipVariant}>
                {query.trim()}
              </Chip>
            </button>
          ) : null}
          {!options.length && !query.trim() ? (
            <p className={pickerEmptyClass}>No options yet. Type a name to create one.</p>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Whole days since the epoch, so two dates compare and subtract by the calendar day. */
const dayNumber = (p: { y: number; m: number; d: number }) =>
  Date.UTC(p.y, p.m - 1, p.d) / 86_400_000;

const dayOfIso = (iso: string | null | undefined): Day | null => {
  const parts = partsOf(iso);
  return parts && { y: parts.y, m: parts.m, d: parts.d };
};

/**
 * A date field that also takes what people say ("fri", "tomorrow", "in 2 weeks", "dec 3") and
 * names the day it resolves to under the field while typing, so Enter is never a surprise.
 */
function DayField({
  ariaLabel,
  order,
  value,
  after,
  onCommit,
}: {
  ariaLabel: string;
  order: DateOrder;
  value: string;
  /** For an end date: the start, so "dec 5" lands after it rather than before. */
  after?: Day | null;
  onCommit: (text: string) => boolean;
}) {
  const [hint, setHint] = useState("");
  return (
    <div
      onInput={(e) => {
        const text = (e.target as HTMLInputElement).value;
        const day =
          text.trim() && text.trim() !== value ? parseDayAfter(text, order, after ?? null) : null;
        setHint(day ? describeDay(day, order) : "");
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") setHint("");
      }}
      onBlur={() => setHint("")}
    >
      <DateField
        ariaLabel={ariaLabel}
        placeholder={datePlaceholder(order)}
        value={value}
        onCommit={(text) => {
          const ok = onCommit(text);
          if (ok) setHint("");
          return ok;
        }}
      />
      <DayHint hint={hint} />
    </div>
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
    const time = { hh: existing?.hh ?? 0, mm: existing?.mm ?? 0 };
    const iso = isoFrom({ ...parts, ...time });
    const startParts = partsOf(v?.start);
    const endParts = partsOf(v?.end);
    if (which === "start") {
      // Moving the start keeps the length of the range: the end moves by the same days.
      let end = v?.end;
      if (hasRange && startParts && endParts) {
        const moved = new Date(
          Date.UTC(
            endParts.y,
            endParts.m - 1,
            endParts.d + dayNumber(parts) - dayNumber(startParts),
          ),
        );
        end = isoFrom({
          y: moved.getUTCFullYear(),
          m: moved.getUTCMonth() + 1,
          d: moved.getUTCDate(),
          hh: endParts.hh,
          mm: endParts.mm,
        });
      }
      onChange({ ...(v ?? {}), start: iso, ...(hasRange ? { end } : {}) });
      return;
    }
    // An end before the start is not a range: it lands on the start's day instead.
    const before = !!startParts && dayNumber(parts) < dayNumber(startParts);
    let endIso =
      before && startParts
        ? isoFrom({ y: startParts.y, m: startParts.m, d: startParts.d, ...time })
        : iso;
    // With a time, the whole timestamps decide: an end on the start's day but earlier in that day
    // takes the start's time, so the range never runs backwards.
    const landed = partsOf(endIso);
    if (
      v?.hasTime &&
      startParts &&
      landed &&
      dayNumber(landed) === dayNumber(startParts) &&
      Date.parse(endIso) < Date.parse(isoFrom(startParts))
    )
      endIso = isoFrom(startParts);
    onChange({ ...(v ?? {}), start: v?.start ?? endIso, end: endIso });
  };

  const commitDate = (which: "start" | "end", text: string): boolean => {
    if (!text.trim()) {
      if (which === "start") onChange(null);
      else onChange({ ...(v ?? {}), end: null });
      return true;
    }
    // The locale's numeric format first, then what people say: "fri", "in 2 weeks", "dec 3".
    const parsed = parseDayAfter(text, locale.order, which === "end" ? dayOfIso(v?.start) : null);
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
            <DayField
              ariaLabel="Start date"
              order={locale.order}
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
              <DayField
                ariaLabel="End date"
                order={locale.order}
                after={dayOfIso(v?.start)}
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
          <div className="mt-2 flex gap-1 rounded-[6px] bg-[var(--bg-hover)] p-0.5">
            {(["start", "end"] as const).map((which) => (
              <button
                key={which}
                type="button"
                onClick={() => setEditing(which)}
                className={cn(
                  "easel-hover h-6 flex-1 rounded-[4px] text-[12px] font-medium capitalize",
                  editing === which
                    ? "bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-[var(--shadow-card)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                )}
                aria-pressed={editing === which}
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

        <div className="mt-2 flex flex-col border-t border-[var(--border)] pt-1.5">
          <label className="flex min-h-7 items-center justify-between gap-3 text-[14px]">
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
          <label className="flex min-h-7 items-center justify-between gap-3 text-[14px]">
            Include time
            <Switch
              checked={!!v?.hasTime}
              // Needs a date to add a time to: an empty cell gets none made up for it.
              disabled={!v?.start}
              onCheckedChange={(on) => v?.start && onChange({ ...v, hasTime: on })}
            />
          </label>
          <div className="flex min-h-7 items-center justify-between gap-3 text-[14px]">
            Remind
            <UiSelect
              className="-mr-2 text-[var(--text-secondary)]"
              disabled={!v?.start}
              value={String((value as any)?.reminder?.amount ?? "none")}
              onValueChange={(amount) =>
                v?.start &&
                onChange({
                  ...v,
                  reminder: amount === "none" ? null : { unit: "day", amount: Number(amount) },
                })
              }
              options={[
                { value: "none", label: "None" },
                { value: "0", label: "On the day" },
                { value: "1", label: "1 day before" },
                { value: "2", label: "2 days before" },
                { value: "7", label: "1 week before" },
              ]}
            />
          </div>
          {v?.start ? (
            <button
              type="button"
              className="easel-hover -mx-1 mt-1 h-7 rounded-[6px] text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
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
  const { members, currentUserId, loadedRows } = useDatabase();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  // The picker's order, fixed when it opens so nobody moves under the pointer while it's open.
  const [rankIds, setRankIds] = useState<string[]>([]);
  // The highlighted row: the top match while typing, moved with the arrow keys.
  const [active, setActive] = useState(0);
  const [navigated, setNavigated] = useState(false);
  const listId = useId();
  const listRef = useRef<HTMLDivElement | null>(null);
  const selected = (value as string[]) ?? [];
  const single = property.config?.limit === "single";
  const computed = ["created_by", "last_edited_by"].includes(property.type);

  const ranked = useMemo(() => {
    const at = new Map(rankIds.map((id, i) => [id, i]));
    return members
      .map((m, i) => ({ m, key: at.get(m.id) ?? rankIds.length + i }))
      .sort((a, b) => a.key - b.key)
      .map(({ m }) => m);
  }, [members, rankIds]);
  const q = query.trim().toLowerCase();
  const matches = ranked.filter((m) => m.name.toLowerCase().includes(q));
  const optionId = (i: number) => `${listId}-${i}`;

  useEffect(() => {
    setNavigated(false);
    setActive(0);
  }, [query]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[id="${CSS.escape(optionId(active))}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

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

  const changeOpen = (next: boolean) => {
    if (next) {
      const uses = (loadedRows?.() ?? []).map((r) => r.values[property.id]);
      setRankIds(rankPeople(members, currentUserId, uses).map((m) => m.id));
      setQuery("");
      setNavigated(false);
      setActive(0);
    }
    setOpen(next);
  };

  const pick = (id: string) => {
    onChange(
      single
        ? selected[0] === id
          ? []
          : [id]
        : selected.includes(id)
          ? selected.filter((s) => s !== id)
          : [...selected, id],
    );
    if (single) setOpen(false);
  };

  const highlighted = !!q || navigated;

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn(cellBase, "text-left")}>
          {content}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[260px] p-0">
        <div className="border-b border-[var(--border)] p-2">
          <Input
            autoFocus
            role="combobox"
            aria-label="Search people"
            aria-expanded
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={
              matches.length && highlighted
                ? optionId(Math.min(active, matches.length - 1))
                : undefined
            }
            placeholder="Search for a person…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if ((e.key === "ArrowDown" || e.key === "ArrowUp") && matches.length) {
                e.preventDefault();
                const down = e.key === "ArrowDown";
                // Nothing shown highlighted yet: the first press lands on the first (or last) row.
                if (!highlighted) setActive(down ? 0 : matches.length - 1);
                else setActive((i) => (i + (down ? 1 : matches.length - 1)) % matches.length);
                setNavigated(true);
                return;
              }
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key !== "Enter" || !highlighted) return;
              e.preventDefault();
              const person = matches[active];
              if (!person) return;
              pick(person.id);
              setQuery("");
            }}
          />
        </div>
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={property.name}
          aria-multiselectable={!single || undefined}
          className="max-h-[280px] overflow-y-auto easel-scroll p-1"
        >
          {matches.length ? null : (
            <p className={pickerEmptyClass}>
              {q ? `No people match “${query.trim()}”.` : "No people to choose from."}
            </p>
          )}
          {matches.map((m, i) => (
            <button
              type="button"
              key={m.id}
              id={optionId(i)}
              role="option"
              tabIndex={-1}
              aria-selected={selected.includes(m.id)}
              data-active={highlighted && i === active ? "" : undefined}
              className={pickerRowClass}
              onClick={() => pick(m.id)}
              onMouseMove={() => setActive(i)}
            >
              <Avatar name={m.name} src={m.avatarUrl} userId={m.id} size={20} />
              <span className="truncate">{m.name}</span>
              {m.id === currentUserId ? (
                <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">You</span>
              ) : null}
              {selected.includes(m.id) ? (
                <Check size={14} className="ml-auto shrink-0 text-[var(--text-secondary)]" />
              ) : null}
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
  // Uploads take a while: what they add to is the value as it is when they finish.
  const latestIds = useRef(ids);
  latestIds.current = ids;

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
                loading="lazy"
                decoding="async"
                className="h-5 w-5 shrink-0 rounded-[3px] object-cover"
              />
            ) : (
              <FileIcon size={14} className="shrink-0 text-[var(--text-secondary)]" />
            )}
            <a
              href={fileSrc(id)}
              target="_blank"
              rel="noopener noreferrer"
              className="max-w-[120px] truncate text-[12px] underline decoration-[var(--text-quaternary)] underline-offset-2"
              title={file?.name}
            >
              {file?.name ?? "File"}
            </a>
            {!readOnly ? (
              <button
                type="button"
                className="easel-hover flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover/file:opacity-100 group-focus-within/file:opacity-100 [@media(pointer:coarse)]:opacity-100"
                onClick={() => onChange(ids.filter((i) => i !== id))}
                aria-label={`Remove ${file?.name ?? "file"}`}
              >
                <X size={14} />
              </button>
            ) : null}
          </span>
        );
      })}
      {!readOnly ? (
        <label
          title="Add files"
          className="easel-hover flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[4px] text-[var(--text-tertiary)] focus-within:bg-[var(--bg-hover)] focus-within:text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
        >
          {uploading ? <Loader2 size={14} className="easel-spin" /> : <Plus size={14} />}
          <input
            type="file"
            multiple
            aria-label="Add files"
            className="sr-only"
            onChange={async (e) => {
              const files = [...(e.target.files ?? [])];
              if (!files.length) return;
              setUploading(true);
              try {
                // One file failing keeps the others: they are added, the failure is said.
                const results = await Promise.allSettled(files.map((f) => uploadFile(f)));
                const uploaded = results.flatMap((r) =>
                  r.status === "fulfilled" ? [r.value] : [],
                );
                if (uploaded.length) onChange([...latestIds.current, ...uploaded]);
                const failed = results.flatMap((r) => (r.status === "rejected" ? [r.reason] : []));
                if (failed.length)
                  toast(
                    failed.length === files.length
                      ? (failed[0] as Error)?.message || "Could not upload the file"
                      : `${failed.length} of ${files.length} files could not be uploaded`,
                    { tone: "error" },
                  );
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

/**
 * The href a stored link cell links to, or null when its text should be shown without a link.
 * Only http(s) for links (a bare "example.com" gets https), mailto: for email, tel: for phone.
 * A stored "javascript:" or "data:" value is never a link.
 */
export function safeHref(text: string, kind: "url" | "email" | "phone"): string | null {
  const raw = text.trim();
  if (!raw) return null;
  if (kind === "email") return /\s/.test(raw) ? null : `mailto:${raw}`;
  if (kind === "phone") {
    const digits = raw.replace(/[^\d+*#]/g, "");
    return digits ? `tel:${digits}` : null;
  }
  try {
    // Without "://" the text is a host, so https is put in front of it and any scheme it
    // might have typed ("javascript:...") becomes a host that does not parse.
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

function UrlCell({ property, value, readOnly, onChange, variant, wrapAll }: CellProps) {
  const multiline = isMultilineField(property, variant, String(value ?? ""), wrapAll);
  const [draft, setDraft] = useState(String(value ?? ""));
  const [editing, setEditing] = useState(false);
  const cancel = useRef(false);
  useEffect(() => setDraft(String(value ?? "")), [value]);

  if (!editing && value) {
    const href = safeHref(String(value), "url");
    const label =
      property.config?.showFullUrl === false ? hostnameOf(String(value)) : String(value);
    const labelClass = cn(
      "underline decoration-[var(--text-quaternary)] underline-offset-2",
      multiline ? "break-all" : "truncate",
    );
    return (
      <span className={cn(multiline ? multilineBase : cellBase, "group/url")}>
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" className={labelClass}>
            {label}
          </a>
        ) : (
          <span className={cn(multiline ? "break-all" : "truncate")}>{label}</span>
        )}
        {!readOnly ? (
          <button
            type="button"
            className={cn(
              cellEditClass,
              "group-hover/url:opacity-100 group-focus-within/url:opacity-100",
            )}
            onClick={() => setEditing(true)}
            aria-label="Edit link"
          >
            <Pencil size={14} />
          </button>
        ) : null}
      </span>
    );
  }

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
        if (cancel.current) {
          cancel.current = false;
          return;
        }
        if (draft !== String(value ?? "")) onChange(draft);
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape") {
          cancel.current = true;
          setDraft(String(value ?? ""));
          e.currentTarget.blur();
        }
      }}
    />
  );
}

function RelationCell({ property, value, readOnly, onChange }: CellProps) {
  const { pageRefs, registerPageRefs } = useDatabase();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ id: string; title: string; icon: any }[]>([]);
  const [loaded, setLoaded] = useState(false);
  const ids = (value as string[]) ?? [];
  // Rows in Trash stay linked, so a restore brings them back, but they aren't shown.
  const shown = ids.filter((id) => !pageRefs.get(id)?.archived);

  useEffect(() => registerPageRefs(ids), [ids.join(",")]);

  useEffect(() => {
    if (!open || !property.config?.targetDatabaseId) return;
    let cancelled = false;
    apiGet<{ rows: RowDTO[] }>(
      `/api/databases/${property.config.targetDatabaseId}/rows?q=${encodeURIComponent(query)}&limit=25`,
    )
      .then((r) => {
        if (cancelled) return;
        setResults(r.rows.map((row) => ({ id: row.id, title: row.title, icon: row.icon })));
        setLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setResults([]);
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, query, property.config?.targetDatabaseId]);

  // What's linked comes first, as in Notion, so it can be unlinked without a search.
  const listed = query.trim()
    ? results
    : [
        ...shown.map((id) => ({
          id,
          title: pageRefs.get(id)?.title ?? "",
          icon: pageRefs.get(id)?.icon,
        })),
        ...results.filter((r) => !ids.includes(r.id)),
      ];

  const content = shown.length ? (
    <span className="flex flex-wrap gap-1">
      {shown.map((id) => (
        <span
          key={id}
          className="flex items-center gap-1 rounded-[4px] bg-[var(--bg-hover)] px-1 text-[12px]"
        >
          <PageIcon icon={pageRefs.get(id)?.icon} size={14} />
          <span
            className="max-w-[140px] truncate underline decoration-[var(--text-quaternary)] underline-offset-2"
            title={pageRefs.get(id)?.title || undefined}
          >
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
        {property.config?.targetDatabaseId ? null : (
          <p className="p-3 text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
            This relation is not linked to a database yet. Choose one in the property’s settings.
          </p>
        )}
        <div
          className={cn(
            "border-b border-[var(--border)] p-2",
            !property.config?.targetDatabaseId && "hidden",
          )}
        >
          <Input
            autoFocus
            aria-label="Search pages"
            placeholder="Search for a page…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div
          className={cn(
            "max-h-[300px] overflow-y-auto easel-scroll p-1",
            !property.config?.targetDatabaseId && "hidden",
          )}
        >
          {listed.map((r) => (
            <button
              type="button"
              key={r.id}
              aria-pressed={ids.includes(r.id)}
              className={pickerRowClass}
              onClick={() =>
                onChange(ids.includes(r.id) ? ids.filter((i) => i !== r.id) : [...ids, r.id])
              }
            >
              <PageIcon icon={r.icon} size={16} />
              <span className="truncate">{r.title || "Untitled"}</span>
              {ids.includes(r.id) ? (
                <Check size={14} className="ml-auto shrink-0 text-[var(--text-secondary)]" />
              ) : null}
            </button>
          ))}
          {!listed.length && !query.trim() ? (
            <p className={pickerEmptyClass}>
              {loaded ? "No pages yet. Type a title to create one." : "Loading…"}
            </p>
          ) : null}
          {query.trim() ? (
            <button
              type="button"
              className={pickerRowClass}
              onClick={async () => {
                let created: { row: RowDTO };
                try {
                  created = await apiPost<{ row: RowDTO }>(
                    `/api/databases/${property.config.targetDatabaseId}/rows`,
                    { title: query.trim() },
                  );
                } catch (e) {
                  toast((e as Error).message || "Could not create the page", { tone: "error" });
                  return;
                }
                onChange([...ids, created.row.id]);
                setQuery("");
              }}
            >
              <Plus size={15} className="shrink-0 text-[var(--text-secondary)]" />
              <span className="truncate">Create “{query.trim()}”</span>
            </button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ComputedCell({ property, value, variant, wrapAll }: CellProps) {
  const core = propertyType(property.type);
  const text = core.toText(value, property.config, { options: property.options });
  const multiline = isMultilineField(property, variant, text, wrapAll);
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
        <NumberMeter
          value={value}
          config={{
            ...config,
            divideBy: config.divideBy ?? (config.numberFormat === "percent" ? 1 : 100),
          }}
        />
        <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-secondary)]">
          {text}
        </span>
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
      className="easel-hover easel-press relative h-6 max-w-full shrink-0 rounded-[6px] border border-[var(--border-strong)] px-2 text-[12px] font-medium hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] disabled:pointer-events-none"
      disabled={running}
      aria-busy={running || undefined}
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
      <span className={cn("block truncate", running && "invisible")}>
        {config.label ?? "Click"}
      </span>
      {running ? (
        <span className="absolute inset-0 flex items-center justify-center">
          <Loader2 size={14} className="easel-spin" />
        </span>
      ) : null}
    </button>
  );
}

function PlaceCell({ value, readOnly, onChange }: CellProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<
    { name: string; lat: number; lng: number; address: string }[]
  >([]);
  const [searched, setSearched] = useState(false);
  const [failed, setFailed] = useState(false);
  // Each search takes a number: a response for an older query never overwrites a newer one.
  const searchSeq = useRef(0);
  const place = value as { name: string; lat: number; lng: number; address?: string } | null;

  if (readOnly || !onChange)
    return (
      <span className={cellBase}>
        {place ? (
          <>
            <MapPin size={14} className="shrink-0 text-[var(--text-secondary)]" />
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
              <MapPin size={14} className="shrink-0 text-[var(--text-secondary)]" />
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
          aria-label="Search places"
          placeholder="Search for a place…"
          value={query}
          onChange={async (e) => {
            const text = e.target.value;
            const seq = ++searchSeq.current;
            setQuery(text);
            if (text.length <= 2) {
              setSearched(false);
              setFailed(false);
              return;
            }
            try {
              const res = await apiGet<{ places: any[] }>(
                `/api/places?q=${encodeURIComponent(text)}`,
              );
              if (seq !== searchSeq.current) return;
              setResults(res.places ?? []);
              setFailed(false);
            } catch {
              if (seq !== searchSeq.current) return;
              setResults([]);
              setFailed(true);
            }
            setSearched(true);
          }}
        />
        <div className="-mx-1 mt-1.5 max-h-[240px] overflow-y-auto easel-scroll">
          {results.map((r) => (
            <button
              type="button"
              key={`${r.lat},${r.lng}`}
              className="easel-hover flex w-full flex-col rounded-[6px] px-2 py-1.5 text-left hover:bg-[var(--bg-hover)]"
              onClick={() => onChange(r)}
            >
              <span className="truncate text-[14px]">{r.name}</span>
              <span className="truncate text-[12px] leading-[16px] text-[var(--text-secondary)]">
                {r.address}
              </span>
            </button>
          ))}
          {failed ? <p className={pickerEmptyClass}>Could not search places. Try again.</p> : null}
          {searched && !failed && !results.length ? (
            <p className={pickerEmptyClass}>No places match “{query.trim()}”.</p>
          ) : null}
          {!searched && !results.length && !place ? (
            <p className={pickerEmptyClass}>Type at least three letters to search.</p>
          ) : null}
        </div>
        {place ? (
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--border)] pt-2 text-[13px]">
            <a
              className="text-[var(--accent-text)] hover:underline"
              href={`https://www.openstreetmap.org/?mlat=${place.lat}&mlon=${place.lng}#map=15/${place.lat}/${place.lng}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open in map
            </a>
            <button
              type="button"
              className="easel-hover -mr-1 h-6 rounded-[6px] px-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              onClick={() => onChange(null)}
            >
              Clear
            </button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

export { cellBase, multilineBase };
