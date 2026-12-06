"use client";

import { cn } from "@/lib/cn";
import { X } from "@/ui/icons";
import {
  type ReactNode,
  forwardRef,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { localeDateOrder, localeUses12Hour } from "../properties/date";
import { useDatabase } from "../ui/context";
import {
  type QuickAddContext,
  type QuickAddPiece,
  parseQuickAdd,
  quickAddDateProperty,
  quickAddPersonProperty,
  quickAddSupported,
  quickAddValues,
} from "./parse";

export type QuickAddRead = { title: string; values: Record<string, unknown>; count: number };

export type QuickAddHandle = {
  /**
   * The title and values `raw` stands for, as the chips show them, with the values laid over
   * `base` (a row's current values or its defaults). `count` is how many pieces were taken.
   */
  read: (raw: string, base?: Record<string, unknown>) => QuickAddRead;
};

const HINT_KEY = "easel:quick-add-hint";
const HINT_SHOWS = 3;

/** Whether the quiet "try 'tomorrow'" placeholder still has a turn: until used, three times. */
function hintTurn(): boolean {
  try {
    const seen = window.localStorage.getItem(HINT_KEY);
    if (seen === "used") return false;
    const count = Number(seen ?? 0);
    if (count >= HINT_SHOWS) return false;
    window.localStorage.setItem(HINT_KEY, String(count + 1));
    return true;
  } catch {
    return false;
  }
}

function hintUsed() {
  try {
    window.localStorage.setItem(HINT_KEY, "used");
  } catch {}
}

const isField = (el: EventTarget | null): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;

/** What quick add reads against in this database: its properties, people and dates. */
export function useQuickAddContext(dateProperty?: string | null): QuickAddContext | null {
  const { database, members, currentUserId, readOnly, loadedRows } = useDatabase();
  // Read once per field: the people this property names most, for `@sa` ties.
  const personValues = useMemo(() => {
    const person = database.properties.find((p) => p.type === "person");
    if (!person || !loadedRows) return [];
    return loadedRows().map((r) => r.values[person.id]);
  }, []);
  return useMemo(() => {
    if (readOnly) return null;
    const date = database.properties.find(
      (p) => p.type === "date" && (p.id === dateProperty || !dateProperty),
    );
    const cfg = (date?.config ?? {}) as { dateFormat?: string; timeFormat?: string };
    const ctx: QuickAddContext = {
      properties: database.properties,
      members,
      meId: currentUserId,
      dateProperty,
      personValues,
      order:
        cfg.dateFormat === "month_day_year"
          ? "mdy"
          : cfg.dateFormat === "day_month_year"
            ? "dmy"
            : cfg.dateFormat === "year_month_day"
              ? "ymd"
              : localeDateOrder(),
      twelveHour: cfg.timeFormat === "12" || (cfg.timeFormat !== "24" && localeUses12Hour()),
    };
    return quickAddSupported(ctx) ? ctx : null;
  }, [database.properties, members, currentUserId, readOnly, dateProperty, personValues]);
}

/**
 * Wraps the field a new row's title is typed into. While the text names a date, a person or
 * an option the database has, the pieces show as chips just under the field; × or Backspace
 * right after a piece keeps it as text, and Escape keeps the whole title as typed (for as
 * long as this field is open). The host reads the result with `read` when it commits.
 * With nothing recognised it renders its children and nothing else.
 */
export const QuickAddField = forwardRef<
  QuickAddHandle,
  {
    children: ReactNode;
    dateProperty?: string | null;
    className?: string;
    /** Puts the one-time hint in the field's placeholder. */
    hint?: boolean;
    /** Reads nothing (the field is an ordinary one), without changing the tree around it. */
    disabled?: boolean;
  }
>(function QuickAddField({ children, dateProperty, className, hint = true, disabled }, ref) {
  const readable = useQuickAddContext(dateProperty);
  const ctx = disabled ? null : readable;
  const { database } = useDatabase();
  const [text, setText] = useState("");
  const [ignored, setIgnored] = useState<string[]>([]);
  const [literal, setLiteral] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const parse = useCallback(
    (raw: string) =>
      !ctx || literal
        ? { title: raw.replace(/\s+/g, " ").trim(), pieces: [] as QuickAddPiece[] }
        : parseQuickAdd(raw, { ...ctx, now: new Date() }, { ignored }),
    [ctx, literal, ignored],
  );
  const result = useMemo(() => parse(text), [parse, text]);
  const pieces = result.pieces;
  const live = pieces.length > 0;

  useImperativeHandle(
    ref,
    () => ({
      read: (raw, base = {}) => {
        const read = parse(raw);
        if (read.pieces.length) hintUsed();
        return {
          title: read.title,
          values: quickAddValues(read.pieces, base, database.properties),
          count: read.pieces.length,
        };
      },
    }),
    [parse, database.properties],
  );

  // The one discoverability touch: a placeholder that says what can be typed, a few times.
  const hintText = useMemo(() => {
    if (!ctx || !hint) return null;
    const date = !!quickAddDateProperty(ctx);
    const person = !!quickAddPersonProperty(ctx) && ctx.members.length > 1;
    if (!date && !person) return null;
    return date && person
      ? "Try “tomorrow” or “@name”"
      : date
        ? "Untitled, or try “tomorrow”"
        : "Untitled, or try “@name”";
  }, [ctx, hint]);
  useLayoutEffect(() => {
    if (!hintText) return;
    const field = wrapRef.current?.querySelector("input, textarea") ?? null;
    if (!isField(field) || field.value || !hintTurn()) return;
    const before = field.placeholder;
    field.placeholder = hintText;
    return () => {
      field.placeholder = before;
    };
  }, [hintText]);

  const sync = (target: EventTarget | null) => {
    if (isField(target) && target.value !== text) setText(target.value);
  };

  const dismiss = (piece: QuickAddPiece) => setIgnored((list) => [...list, piece.key]);

  return (
    <div
      ref={wrapRef}
      className={cn("contents", className)}
      data-quick-add=""
      data-quick-add-live={live ? "" : undefined}
      onInputCapture={(e) => sync(e.target)}
      onKeyUpCapture={(e) => sync(e.target)}
      onFocusCapture={(e) => sync(e.target)}
      onPasteCapture={(e) => {
        // Several lines are a paste of rows, never a sentence to read.
        if (/[\r\n]/.test(e.clipboardData.getData("text/plain").trim())) setLiteral(true);
      }}
      onKeyDownCapture={(e) => {
        if (!live || !isField(e.target)) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setLiteral(true);
          return;
        }
        if (e.key === "Backspace" && !e.metaKey && !e.ctrlKey && !e.altKey) {
          const field = e.target;
          if (field.selectionStart !== field.selectionEnd) return;
          const caret = field.selectionStart ?? -1;
          const piece = pieces.find((p) => p.end === caret);
          if (!piece) return;
          e.preventDefault();
          e.stopPropagation();
          dismiss(piece);
        }
      }}
    >
      {children}
      {live ? <QuickAddChips anchor={wrapRef} pieces={pieces} onDismiss={dismiss} /> : null}
    </div>
  );
});

/** The recognised pieces, in a quiet strip under the field. */
function QuickAddChips({
  anchor,
  pieces,
  onDismiss,
}: {
  anchor: React.RefObject<HTMLDivElement | null>;
  pieces: QuickAddPiece[];
  onDismiss: (piece: QuickAddPiece) => void;
}) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const strip = stripRef.current;
    const measure = () => {
      const field = anchor.current?.querySelector("input, textarea") ?? null;
      const box = (field?.closest("[data-cell]") ?? field)?.getBoundingClientRect();
      if (!box || !strip) return;
      const width = strip.offsetWidth;
      const left = Math.max(8, Math.min(box.left - 4, window.innerWidth - width - 8));
      setPlace((prev) =>
        prev && prev.top === box.bottom + 4 && prev.left === left
          ? prev
          : { top: box.bottom + 4, left },
      );
    };
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  });

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return createPortal(
    <div
      ref={stripRef}
      role="status"
      aria-live="polite"
      // Clicks here must not take focus from the field, or reach the card or grid behind it.
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onPointerDown={stop}
      onClick={stop}
      onDoubleClick={stop}
      onContextMenu={stop}
      className={cn(
        "easel-popper fixed z-[60] flex max-w-[calc(100vw-16px)] flex-wrap items-center gap-1 rounded-[6px] border border-[var(--border)] bg-[var(--bg-primary)] p-1 text-[12px] leading-[16px]",
        !place && "invisible",
      )}
      style={{ top: place?.top ?? 0, left: place?.left ?? 0, boxShadow: "var(--shadow-card)" }}
    >
      {pieces.map((piece) => (
        <span
          key={piece.key}
          className="inline-flex h-6 min-w-0 items-center gap-1 rounded-[4px] bg-[var(--bg-hover)] pl-2 pr-0.5"
        >
          <span className="shrink-0 text-[var(--text-secondary)]">{piece.propertyName}</span>
          <span
            className="min-w-0 truncate font-medium text-[var(--text-primary)]"
            style={
              piece.color && piece.color !== "default"
                ? { color: `var(--chip-text-${piece.color})` }
                : undefined
            }
          >
            {piece.label}
          </span>
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Keep “${piece.source}” in the title`}
            title="Keep as text"
            onClick={() => onDismiss(piece)}
            className="easel-hover grid size-5 shrink-0 place-items-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]"
          >
            <X size={12} />
          </button>
        </span>
      ))}
      <span className="px-1 text-[11px] text-[var(--text-tertiary)] [@media(pointer:coarse)]:hidden">
        Esc keeps it all as text
      </span>
    </div>,
    document.body,
  );
}
