"use client";

import type { DatabaseStore } from "@/database/store";
import type { GroupResult, RowDTO, ViewDTO } from "@/database/types";
import { PropertyCell } from "@/database/ui/cells";
import { useDatabase } from "@/database/ui/context";
import { useMarquee } from "@/database/ui/use-marquee";
import { cn } from "@/lib/cn";
import { chipTextVar, chipVar } from "@/lib/colors";
import {
  Archive,
  Check,
  ChevronRight,
  Inbox,
  Loader2,
  Mail,
  MailOpen,
  Paperclip,
  Sparkles,
  Star,
  Tag,
  Trash2,
  X,
} from "@/ui/icons";
import { Checkbox } from "@/ui/inputs";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
} from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ColorDot } from "../bits";
import { prefetchMailRow } from "../email-view";
import { isTypingTarget, keysTakenElsewhere, mailChanged, useMailApp } from "./context";
import {
  type MailLine,
  accountForSource,
  builtInProps,
  foldConversations,
  folderOf,
  labelOptions,
  lineDate,
  lineNames,
  readLine,
  timeSection,
  withStates,
} from "./model";
import { hideRows, rowsLeavingView, settleHide, unhide, useHiddenRows } from "./optimistic";

type Section = { key: string; label: string; color?: string; chip: boolean; lines: MailLine[] };

/**
 * The mailbox list: the open view's rows drawn as a mailbox. Still a grid (sender, subject,
 * date line up down the page) but without rules between rows or columns. The view decides
 * which rows, their order and grouping; conversations fold into one line; a view's own extra
 * properties show as quiet chips after the subject.
 */
export function MailList({ store, view }: { store: DatabaseStore; view: ViewDTO }) {
  const { boot, info, openId } = useMailApp();
  const db = useDatabase();
  const { toast, dismiss } = useToast();
  const options = useMemo(() => labelOptions(db.database, info), [db.database, info]);
  // Emails an action just took out of this view, gone before the server has answered.
  const hidden = useHiddenRows(view.id);
  const folder = folderOf(view);
  const foldThreads = view.options.mailThreads !== false;
  const builtIn = useMemo(() => builtInProps(info), [info]);
  const visible = view.visibleProperties ?? [];
  const extras = useMemo(
    () =>
      visible
        .filter((id) => !builtIn.has(id))
        .map((id) => db.database.properties.find((p) => p.id === id))
        .filter((p): p is NonNullable<typeof p> => !!p),
    [visible.join(), builtIn, db.database.properties],
  );
  const showPreview = visible.includes(info.props.preview);
  const showSource = visible.includes(info.props.source) && boot.accounts.length > 1;
  const showLabels = !visible.length || visible.includes(info.props.labels);
  const groupedByLabel = view.group?.propertyId === info.props.labels;

  const toLines = useCallback(
    (rows: RowDTO[]) => {
      const lines = (hidden.size ? rows.filter((r) => !hidden.has(r.id)) : rows).map((r) =>
        readLine(r, info),
      );
      return foldThreads ? foldConversations(lines) : lines;
    },
    [info, foldThreads, hidden],
  );

  const sections = useMemo<Section[]>(() => {
    if (store.groups) {
      const groupProp = db.database.properties.find((p) => p.id === view.group?.propertyId);
      const chip = !!groupProp && ["select", "multi_select", "status"].includes(groupProp.type);
      return (
        store.groups
          .filter((g: GroupResult) => g.count > 0 || (g.rows?.length ?? 0) > 0)
          .map((g) => ({
            key: g.key,
            label: g.label || (chip ? `No ${groupProp?.name.toLowerCase() ?? "value"}` : "None"),
            color: g.color,
            chip: chip && !!g.key,
            lines: toLines(g.rows ?? []),
            emptied: !!g.rows?.length && (g.rows ?? []).every((r) => hidden.has(r.id)),
          }))
          // A group whose every loaded email just left goes with them, as it will on reload.
          .filter((g) => !g.emptied)
          .map(({ emptied: _, ...g }) => g)
      );
    }
    const lines = toLines(store.rows);
    const byDate = view.sorts[0]?.property === info.props.date || !view.sorts.length;
    if (!byDate || view.options.mailSections === false)
      return [{ key: "all", label: "", chip: false, lines }];
    const now = new Date();
    const out: Section[] = [];
    for (const line of lines) {
      const s = timeSection(line.date, now);
      const last = out[out.length - 1];
      if (last?.key === s.key) last.lines.push(line);
      else out.push({ key: s.key, label: s.label, chip: false, lines: [line] });
    }
    return out;
  }, [store.groups, store.rows, toLines, view, db.database.properties, info.props.date, hidden]);

  // Folded sections: a grouped view keeps them on its group (as database views do), a date-
  // sectioned one in the view's options.
  const collapsed = useMemo(
    () =>
      new Set(store.groups ? (view.group?.collapsed ?? []) : (view.options.mailCollapsed ?? [])),
    [store.groups, view.group?.collapsed, view.options.mailCollapsed],
  );
  const toggleSection = (key: string) => {
    const next = new Set(collapsed);
    next.has(key) ? next.delete(key) : next.add(key);
    if (store.groups && view.group)
      void store.updateView({ group: { ...view.group, collapsed: [...next] } });
    else void store.updateView({ options: { ...view.options, mailCollapsed: [...next] } });
  };

  const flat = useMemo(
    () => sections.flatMap((s) => (collapsed.has(s.key) ? [] : s.lines)),
    [sections, collapsed],
  );
  const flatRef = useRef(flat);
  flatRef.current = flat;

  // ── Selection and the keyboard cursor ────────────────────────────────────────────────────
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [cursor, setCursor] = useState<string | null>(null);
  const anchor = useRef<string | null>(null);
  useEffect(() => {
    setSelected(new Set());
    setCursor(null);
  }, [view.id]);
  useEffect(() => {
    // Lines that left the view leave the selection.
    setSelected((prev) => {
      if (!prev.size) return prev;
      const ids = new Set(flat.map((l) => l.id));
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [flat]);
  useEffect(() => {
    if (openId) setCursor(openId);
  }, [openId]);

  const toggleSelect = (line: MailLine, range: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (range && anchor.current) {
        const ids = flatRef.current.map((l) => l.id);
        const a = ids.indexOf(anchor.current);
        const b = ids.indexOf(line.id);
        if (a >= 0 && b >= 0) {
          const on = !prev.has(line.id);
          for (const id of ids.slice(Math.min(a, b), Math.max(a, b) + 1))
            on ? next.add(id) : next.delete(id);
          return next;
        }
      }
      next.has(line.id) ? next.delete(line.id) : next.add(line.id);
      return next;
    });
    anchor.current = line.id;
  };

  // ── Actions: writes to the State and Labels properties, which Mail turns into mail actions ──
  const rowValue = (id: string, prop: string) =>
    (db.rowById(id) ?? flatRef.current.find((l) => l.rowIds.includes(id))?.row)?.values[prop];

  /**
   * The open email is leaving the view: the reader moves on to the next line (the one above,
   * at the end), skipping lines leaving with it, or closes when none is left.
   */
  const leaveOpen = useCallback(
    (from: string, leaving: ReadonlySet<string>) => {
      const lines = flatRef.current;
      const at = lines.findIndex((l) => l.id === from);
      const stays = (l: MailLine) => !l.rowIds.every((id) => leaving.has(id)) && l.id !== from;
      const next =
        (at >= 0 ? lines.slice(at + 1).find(stays) : undefined) ??
        (at >= 0 ? [...lines.slice(0, at)].reverse().find(stays) : undefined);
      if (!next) {
        window.dispatchEvent(new CustomEvent("easel:mail-reader-close"));
        return;
      }
      setCursor(next.id);
      db.openRow(next.id, "side");
      requestAnimationFrame(() =>
        document
          .querySelector(`[data-mail-line="${CSS.escape(next.id)}"]`)
          ?.scrollIntoView({ block: "nearest" }),
      );
    },
    [db],
  );
  const leaveOpenRef = useRef(leaveOpen);
  leaveOpenRef.current = leaveOpen;
  const openIdRef = useRef(openId);
  openIdRef.current = openId;

  /**
   * Writes the State of these lines' emails. The list shows it at once: values change in place
   * and lines the change takes out of the view go now (and come back if it fails or is undone).
   */
  const setStates = useCallback(
    async (
      lines: MailLine[],
      change: Record<string, boolean>,
      done?: string,
      undo?: Record<string, boolean>,
    ) => {
      const ids = lines.flatMap((l) => l.rowIds);
      if (!ids.length) return;
      const prop = info.props.state;
      const rowOf = (id: string) =>
        db.rowById(id) ?? flatRef.current.find((l) => l.rowIds.includes(id))?.row;
      const before = ids.map((id) => ({
        pageId: id,
        values: { [prop]: rowValue(id, prop) ?? [] },
      }));
      const updates = ids.map((id) => ({
        pageId: id,
        values: { [prop]: withStates(rowValue(id, prop), info, change) },
      }));
      const leaving = rowsLeavingView(
        store,
        updates.flatMap((u) => {
          const row = rowOf(u.pageId);
          return row ? [{ row, values: u.values }] : [];
        }),
      );
      const token = leaving.length && store.view ? hideRows(store.view.id, leaving) : null;
      const open = openIdRef.current;
      if (token && open && leaving.includes(open)) leaveOpenRef.current(open, new Set(leaving));
      const write = db.writeCells(updates);
      const takeBack = () => {
        if (token) unhide(token);
        // After the change itself, so the two can't land in the wrong order.
        void write
          .catch(() => {})
          .then(() => db.writeCells(before))
          .catch(() => toast("Couldn’t undo that", { tone: "error" }))
          .finally(mailChanged);
      };
      const toastId = done
        ? toast(done, { action: undo ? { label: "Undo", onClick: takeBack } : undefined })
        : null;
      try {
        await write;
        if (token) settleHide(token);
        // The app coalesces this into one row reload and one bootstrap refresh.
        mailChanged();
      } catch {
        // The store has already put the values back; the lines come back with them.
        if (token) unhide(token);
        if (toastId) dismiss(toastId);
        toast("That didn’t go through. Try again.", { tone: "error" });
      }
    },
    [db, info, store, toast, dismiss],
  );

  const setLabel = useCallback(
    async (lines: MailLine[], labelId: string, on: boolean) => {
      const ids = lines.flatMap((l) => l.rowIds);
      try {
        await db.writeCells(
          ids.map((id) => {
            const current = new Set<string>(
              (rowValue(id, info.props.labels) as string[] | undefined) ?? [],
            );
            on ? current.add(labelId) : current.delete(labelId);
            return { pageId: id, values: { [info.props.labels]: [...current] } };
          }),
        );
        mailChanged();
      } catch {
        toast("Couldn’t change the label. Try again.", { tone: "error" });
      }
    },
    [db, info, toast],
  );

  const many = (n: number, one: string) =>
    n === 1 ? one : `${n} conversations ${one.toLowerCase()}`;
  const archive = (lines: MailLine[]) =>
    void setStates(lines, { Inbox: false, Archived: true }, many(lines.length, "Archived"), {});
  const unarchive = (lines: MailLine[]) =>
    void setStates(
      lines,
      { Inbox: true, Archived: false, Deleted: false, Spam: false },
      many(lines.length, "Moved to Inbox"),
      {},
    );
  const trash = (lines: MailLine[]) =>
    void setStates(lines, { Deleted: true }, many(lines.length, "Moved to Trash"), {});
  const restore = (lines: MailLine[]) =>
    void setStates(lines, { Deleted: false }, many(lines.length, "Restored"), {});
  const markRead = (lines: MailLine[], read: boolean) => void setStates(lines, { Unread: !read });
  const star = (lines: MailLine[], on: boolean) => void setStates(lines, { Starred: on });
  const notSpam = (lines: MailLine[]) =>
    void setStates(lines, { Spam: false, Inbox: true }, many(lines.length, "Moved to Inbox"), {});

  const selectedLines = flat.filter((l) => selected.has(l.id));

  // ── Keys ─────────────────────────────────────────────────────────────────────────────────
  const keys = useRef({ archive, trash, markRead, star, unarchive });
  keys.current = { archive, trash, markRead, star, unarchive };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target) || keysTakenElsewhere())
        return;
      const lines = flatRef.current;
      if (!lines.length) return;
      const inReader = !!document.activeElement?.closest("[data-mail-reader]");
      const at = cursor ? lines.findIndex((l) => l.id === cursor) : -1;
      const move = (d: number) => {
        const next = lines[Math.max(0, Math.min(lines.length - 1, (at < 0 ? -1 : at) + d))];
        if (!next) return;
        setCursor(next.id);
        if (openId) db.openRow(next.id, "side");
        requestAnimationFrame(() =>
          document
            .querySelector(`[data-mail-line="${CSS.escape(next.id)}"]`)
            ?.scrollIntoView({ block: "nearest" }),
        );
      };
      const targets = () => {
        const picked = lines.filter((l) => selected.has(l.id));
        if (picked.length) return picked;
        const current = lines[at];
        return current ? [current] : [];
      };
      const k = keys.current;
      let handled = true;
      switch (e.key) {
        case "j":
        case "ArrowDown":
          move(1);
          break;
        case "k":
        case "ArrowUp":
          move(-1);
          break;
        case "Enter":
        case "o":
          if (at >= 0 && !openId) db.openRow(lines[at]!.id, "side");
          else handled = false;
          break;
        case "x":
          if (at >= 0) toggleSelect(lines[at]!, e.shiftKey);
          break;
        case "Escape":
          if (selected.size && !openId) setSelected(new Set());
          else handled = false;
          break;
        default:
          handled = false;
      }
      // The reader handles its own email's keys; these act on the list's selection or cursor.
      if (!handled && !openId && !inReader) {
        handled = true;
        const list = targets();
        if (!list.length) return;
        switch (e.key) {
          case "e":
            list[0]!.inbox ? k.archive(list) : k.unarchive(list);
            break;
          case "#":
            k.trash(list);
            break;
          case "s":
            k.star(list, !list[0]!.starred);
            break;
          case "U":
            k.markRead(list, false);
            break;
          case "I":
            k.markRead(list, true);
            break;
          default:
            handled = false;
        }
      }
      if (handled) e.preventDefault();
    };
    const onStep = (e: Event) => {
      const dir = (e as CustomEvent<{ dir: 1 | -1 }>).detail?.dir ?? 1;
      const lines = flatRef.current;
      const at = lines.findIndex((l) => l.id === (openId ?? cursor));
      const next = lines[Math.max(0, Math.min(lines.length - 1, at + dir))];
      if (!next || next.id === openId) return;
      setCursor(next.id);
      db.openRow(next.id, "side");
      document
        .querySelector(`[data-mail-line="${CSS.escape(next.id)}"]`)
        ?.scrollIntoView({ block: "nearest" });
    };
    const onOpenRow = (e: Event) => {
      const rowId = (e as CustomEvent<{ rowId?: string }>).detail?.rowId;
      if (rowId) db.openRow(rowId, "side");
    };
    // The reader's email is leaving the view (archived, trashed… from the reader).
    const onLeave = (e: Event) => {
      const detail = (e as CustomEvent<{ rowId: string; rowIds: string[]; handled?: boolean }>)
        .detail;
      if (!detail?.rowId) return;
      detail.handled = true;
      leaveOpenRef.current(detail.rowId, new Set(detail.rowIds));
    };
    window.addEventListener("easel:mail-leave", onLeave);
    window.addEventListener("easel:mail-open", onOpenRow);
    window.addEventListener("keydown", onKey);
    window.addEventListener("easel:mail-step", onStep);
    return () => {
      window.removeEventListener("easel:mail-leave", onLeave);
      window.removeEventListener("easel:mail-open", onOpenRow);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("easel:mail-step", onStep);
    };
  }, [cursor, openId, selected, db]);

  // ── Drag to select, as in database tables: a rectangle from the margin or across rows ──────
  const gridRef = useRef<HTMLDivElement | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  useMarquee({
    rootRef: gridRef,
    ready: flat.length > 0,
    enabled: true,
    startsAt: (target) =>
      !target.closest("button, a, input, [role=checkbox], [data-no-marquee], [role=menu]"),
    hitTest: (rect) => {
      const root = gridRef.current;
      if (!root) return [];
      const ids: string[] = [];
      for (const node of root.querySelectorAll<HTMLElement>("[data-mail-line]")) {
        const box = node.getBoundingClientRect();
        if (box.bottom > rect.top && box.top < rect.bottom) ids.push(node.dataset.mailLine!);
      }
      return ids;
    },
    selection: () => selectedRef.current,
    onChange: (next) => setSelected(next),
    onEmptyClick: () => setSelected(new Set()),
  });

  // ── Paging: more rows as the end comes into view ─────────────────────────────────────────
  const sentinel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !store.hasMore || store.groups) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !store.loadingMore) void store.loadMore();
      },
      { rootMargin: "400px" },
    );
    io.observe(node);
    return () => io.disconnect();
  }, [store.hasMore, store.loadingMore, store.groups, store.loadMore]);

  // Empty means no mail in the view, not every section folded away.
  if (!sections.some((s) => s.lines.length)) return <EmptyFolder folder={folder} />;

  const lineProps = {
    options,
    extras,
    showPreview,
    showSource,
    showLabels,
    boot,
    folder,
  };

  return (
    <div className="relative pb-16" data-mail-list>
      {selected.size ? (
        <BulkBar
          count={selected.size}
          lines={selectedLines}
          labels={boot.labels}
          onClear={() => setSelected(new Set())}
          onSelectAll={() => setSelected(new Set(flat.map((l) => l.id)))}
          allSelected={selected.size === flat.length}
          onArchive={() =>
            (selectedLines.every((l) => l.inbox) ? archive : unarchive)(selectedLines)
          }
          inbox={selectedLines.every((l) => l.inbox)}
          onTrash={() => (folder === "trash" ? restore : trash)(selectedLines)}
          inTrash={folder === "trash"}
          onRead={(read) => markRead(selectedLines, read)}
          onLabel={(id, on) => void setLabel(selectedLines, id, on)}
        />
      ) : null}
      <div
        ref={gridRef}
        role="grid"
        aria-label={view.name}
        aria-multiselectable
        className="flex flex-col"
      >
        {sections.map((section) => {
          const folded = collapsed.has(section.key);
          const picked = section.lines.filter((l) => selected.has(l.id)).length;
          return (
            <Fragment key={section.key}>
              {section.label ? (
                <SectionHeader
                  section={section}
                  folded={folded}
                  onFold={() => toggleSection(section.key)}
                  picked={picked}
                  selecting={selected.size > 0}
                  onPick={(all) =>
                    setSelected((prev) => {
                      const next = new Set(prev);
                      for (const l of section.lines) all ? next.add(l.id) : next.delete(l.id);
                      return next;
                    })
                  }
                />
              ) : null}
              {folded ? null : (
                <div role="rowgroup">
                  {section.lines.map((line, index) => (
                    <Line
                      key={line.id}
                      line={line}
                      joinUp={
                        selected.has(line.id) && selected.has(section.lines[index - 1]?.id ?? "")
                      }
                      joinDown={
                        selected.has(line.id) && selected.has(section.lines[index + 1]?.id ?? "")
                      }
                      hideLabelId={groupedByLabel ? section.key : undefined}
                      {...lineProps}
                      active={openId === line.id}
                      focused={cursor === line.id}
                      selected={selected.has(line.id)}
                      selecting={selected.size > 0}
                      onOpen={() => {
                        setCursor(line.id);
                        db.openRow(line.id, "side");
                      }}
                      onToggle={(range) => toggleSelect(line, range)}
                      onArchive={() => (line.inbox ? archive : unarchive)([line])}
                      onTrash={() => (line.trashed ? restore : trash)([line])}
                      onRead={(read) => markRead([line], read)}
                      onStar={() => star([line], !line.starred)}
                      onNotSpam={() => notSpam([line])}
                      onLabel={(id, on) => void setLabel([line], id, on)}
                    />
                  ))}
                </div>
              )}
              {!folded && store.groups?.find((g) => g.key === section.key)?.nextCursor ? (
                <button
                  type="button"
                  onClick={() => void store.loadMoreGroup(section.key)}
                  className="ml-8 mt-1 h-7 rounded-[6px] px-2 text-left text-[13px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
                >
                  Load more
                </button>
              ) : null}
            </Fragment>
          );
        })}
      </div>
      <div ref={sentinel} aria-hidden className="h-px" />
      {store.loadingMore ? (
        <div className="flex justify-center py-4 text-[var(--text-tertiary)]">
          <Loader2 size={16} className="easel-spin" />
        </div>
      ) : null}
    </div>
  );
}

function SectionHeader({
  section,
  folded,
  onFold,
  picked,
  selecting,
  onPick,
}: {
  section: Section;
  folded: boolean;
  onFold: () => void;
  /** How many of the section's lines are selected. */
  picked: number;
  selecting: boolean;
  onPick: (all: boolean) => void;
}) {
  const all = picked > 0 && picked === section.lines.length;
  return (
    <div
      className="group/section mb-1 mt-6 flex items-center gap-2 border-b border-[var(--divider,var(--border))] pb-1.5 pl-1 first:mt-1 md:gap-4"
      data-no-marquee
    >
      <span
        className={cn(
          "flex w-[28px] shrink-0 justify-center",
          !(selecting || picked) && "invisible group-hover/section:visible",
        )}
      >
        <Checkbox
          checked={all}
          onCheckedChange={() => onPick(!all)}
          aria-label={`Select everything in ${section.label}`}
        />
      </span>
      {/* The heading starts where the senders do, with the fold arrow after it. */}
      <button
        type="button"
        onClick={onFold}
        aria-expanded={!folded}
        aria-label={folded ? `Show ${section.label}` : `Hide ${section.label}`}
        className="flex h-6 items-center gap-1.5 rounded-[4px]"
      >
        {section.chip ? (
          <span
            className="inline-flex h-[22px] items-center rounded-[4px] px-1.5 text-[14px] leading-none"
            style={{
              background: chipVar(section.color ?? "gray"),
              color: chipTextVar(section.color ?? "gray"),
            }}
          >
            {section.label}
          </span>
        ) : (
          <span className="text-[14px] font-semibold text-[var(--text-primary)]">
            {section.label}
          </span>
        )}
        <span className="text-[12px] tabular-nums text-[var(--text-tertiary)]">
          {section.lines.length}
        </span>
        <ChevronRight
          size={13}
          className={cn(
            "text-[var(--text-tertiary)] transition-[transform,opacity]",
            folded ? "opacity-100" : "rotate-90 opacity-0 group-hover/section:opacity-100",
          )}
        />
      </button>
    </div>
  );
}

type LineProps = {
  line: MailLine;
  /** The label the section is headed by: its chip would only repeat the heading. */
  hideLabelId?: string;
  /** Selected with the line above / below: the highlight runs on without a seam. */
  joinUp?: boolean;
  joinDown?: boolean;
  options: ReturnType<typeof labelOptions>;
  extras: import("@/database/types").PropertyDTO[];
  showPreview: boolean;
  showSource: boolean;
  showLabels: boolean;
  boot: ReturnType<typeof useMailApp>["boot"];
  folder: ReturnType<typeof folderOf>;
  active: boolean;
  focused: boolean;
  selected: boolean;
  selecting: boolean;
  onOpen: () => void;
  onToggle: (range: boolean) => void;
  onArchive: () => void;
  onTrash: () => void;
  onRead: (read: boolean) => void;
  onStar: () => void;
  onNotSpam: () => void;
  onLabel: (id: string, on: boolean) => void;
};

const iconButton =
  "easel-hover flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]";

function Line(props: LineProps) {
  const { line, options, active, focused, selected } = props;
  const peekTimer = useRef(0);
  const account = props.showSource ? accountForSource(props.boot, line.sourceId) : null;
  const labels = props.showLabels
    ? line.labelIds
        .filter((id) => id !== props.hideLabelId)
        .map((id) => options.get(id))
        .filter((o): o is NonNullable<typeof o> => !!o)
    : [];
  const autoIds = new Set(props.boot.labels.filter((l) => l.auto).map((l) => l.id));
  return (
    <div
      role="row"
      aria-selected={selected}
      data-mail-line={line.id}
      data-row-id={line.id}
      onPointerEnter={(e) => {
        if (e.pointerType !== "mouse") return;
        window.clearTimeout(peekTimer.current);
        peekTimer.current = window.setTimeout(() => prefetchMailRow(line.id), 80);
      }}
      onPointerLeave={() => window.clearTimeout(peekTimer.current)}
      onPointerDown={() => prefetchMailRow(line.id)}
      onClick={(e) => {
        if (e.shiftKey || e.metaKey || e.ctrlKey || props.selecting) {
          e.preventDefault();
          props.onToggle(e.shiftKey);
          return;
        }
        props.onOpen();
      }}
      className={cn(
        "group/line relative grid cursor-pointer select-none items-center rounded-[8px] text-[14px]",
        "grid-cols-[28px_minmax(0,1fr)_auto] grid-rows-[auto_auto] gap-x-2 py-2 pl-1 pr-3",
        props.joinUp && "rounded-t-none",
        props.joinDown && "rounded-b-none",
        "md:h-[40px] md:grid-cols-[28px_minmax(150px,220px)_minmax(0,1fr)_auto] md:grid-rows-1 md:gap-x-4 md:py-0",
        active || selected ? "bg-[var(--accent-bg,var(--bg-hover))]" : "hover:bg-[var(--bg-hover)]",
        focused && !active && "ring-1 ring-inset ring-[var(--border-strong)]",
      )}
    >
      {/* Gutter: the unread dot, or the select box on hover */}
      <div
        role="gridcell"
        className="row-span-2 flex h-full items-center justify-center self-stretch md:row-span-1"
      >
        <span
          className={cn(
            "h-[7px] w-[7px] rounded-full bg-[var(--accent)]",
            !line.unread && "invisible",
            (props.selecting || selected) && "hidden",
            "group-hover/line:hidden",
          )}
          aria-label={line.unread ? "Unread" : undefined}
        />
        <span
          className={cn("hidden", (props.selecting || selected) && "flex", "group-hover/line:flex")}
          onClick={(e) => {
            e.stopPropagation();
            props.onToggle(e.shiftKey);
          }}
        >
          <Checkbox
            checked={selected}
            onCheckedChange={() => {}}
            tabIndex={-1}
            aria-label={`Select “${line.subject}”`}
          />
        </span>
      </div>

      {/* Who */}
      <div
        role="gridcell"
        className={cn(
          "flex min-w-0 items-center gap-1.5 truncate",
          line.unread ? "font-semibold text-[var(--text-primary)]" : "text-[var(--text-primary)]",
        )}
      >
        <span
          className={cn(
            "truncate",
            (line.draft || line.scheduled) && "text-[var(--color-text-red,#d44c47)]",
          )}
        >
          {lineNames(line)}
        </span>
        {line.count > 1 ? (
          <span className="shrink-0 text-[12px] font-normal tabular-nums text-[var(--text-tertiary)]">
            {line.count}
          </span>
        ) : null}
      </div>

      {/* What: subject, labels, the view's own properties */}
      <div
        role="gridcell"
        className="col-span-2 col-start-2 row-start-2 flex min-w-0 items-center gap-2 md:col-span-1 md:col-start-3 md:row-start-1"
      >
        {line.starred ? (
          <Star
            size={13}
            className="shrink-0 fill-current text-[var(--color-text-yellow,#cb912f)]"
          />
        ) : null}
        <span
          className={cn(
            "min-w-0 truncate",
            line.unread ? "font-medium text-[var(--text-primary)]" : "text-[var(--text-primary)]",
            labels.length || props.showPreview ? "shrink" : "flex-1",
          )}
        >
          {line.subject}
        </span>
        {labels.map((l) => (
          <span
            key={l.id}
            className="inline-flex h-[20px] max-w-[160px] shrink-0 items-center gap-1 rounded-[4px] px-1.5 text-[12px] leading-none max-sm:hidden"
            style={{ background: chipVar(l.color), color: chipTextVar(l.color) }}
          >
            {autoIds.has(l.id) ? <Sparkles size={10} className="shrink-0 opacity-70" /> : null}
            <span className="truncate">{l.name}</span>
          </span>
        ))}
        {props.extras.map((p) => {
          const value = line.row.values[p.id];
          if (value === null || value === undefined || (Array.isArray(value) && !value.length))
            return null;
          return (
            <span
              key={p.id}
              className="flex min-w-0 max-w-[200px] shrink-0 items-center text-[12px] max-sm:hidden"
            >
              <PropertyCell
                property={p}
                row={line.row}
                value={value}
                readOnly
                variant="card"
                onChange={() => {}}
              />
            </span>
          );
        })}
        {props.showPreview && line.preview ? (
          <span className="min-w-0 flex-1 truncate text-[var(--text-tertiary)]">
            {line.preview}
          </span>
        ) : null}
        {line.attachments ? (
          <Paperclip size={13} className="ml-auto shrink-0 text-[var(--text-tertiary)]" />
        ) : null}
      </div>

      {/* When, and the quick actions over it on hover */}
      <div
        role="gridcell"
        className="col-start-3 row-start-1 flex items-center justify-end gap-2 md:col-start-4"
      >
        {account ? (
          <Tooltip label={account.address}>
            <span className="flex">
              <ColorDot color={account.color} size={7} />
            </span>
          </Tooltip>
        ) : null}
        <time
          dateTime={line.date ?? undefined}
          className={cn(
            "min-w-[64px] whitespace-nowrap text-right text-[13px] tabular-nums",
            line.unread ? "text-[var(--text-secondary)]" : "text-[var(--text-tertiary)]",
            "md:group-hover/line:invisible",
          )}
        >
          {lineDate(line.date)}
        </time>
        <LineActions {...props} />
      </div>
    </div>
  );
}

function LineActions(props: LineProps) {
  const { line } = props;
  const stop = (fn: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    fn();
  };
  return (
    <div
      className="absolute right-2 top-1/2 hidden -translate-y-1/2 items-center gap-0.5 rounded-[8px] border border-[var(--border)] bg-[var(--bg-primary)] p-0.5 shadow-[var(--shadow-sm,0_1px_2px_rgba(15,15,15,0.06))] md:group-hover/line:flex"
      onClick={(e) => e.stopPropagation()}
    >
      {props.folder === "spam" || line.spam ? (
        <Tooltip label="Not spam">
          <button
            type="button"
            aria-label="Not spam"
            className={iconButton}
            onClick={stop(props.onNotSpam)}
          >
            <Inbox size={15} />
          </button>
        </Tooltip>
      ) : line.draft || line.scheduled ? null : (
        <Tooltip
          label={line.inbox ? "Archive" : "Move to Inbox"}
          shortcut={line.inbox ? "E" : undefined}
        >
          <button
            type="button"
            aria-label={line.inbox ? "Archive" : "Move to Inbox"}
            className={iconButton}
            onClick={stop(props.onArchive)}
          >
            {line.inbox ? <Archive size={15} /> : <Inbox size={15} />}
          </button>
        </Tooltip>
      )}
      {line.draft || line.scheduled ? null : (
        <Tooltip
          label={line.trashed ? "Restore" : "Move to Trash"}
          shortcut={line.trashed ? undefined : "#"}
        >
          <button
            type="button"
            aria-label={line.trashed ? "Restore" : "Move to Trash"}
            className={iconButton}
            onClick={stop(props.onTrash)}
          >
            <Trash2 size={15} />
          </button>
        </Tooltip>
      )}
      <Tooltip
        label={line.unread ? "Mark as read" : "Mark as unread"}
        shortcut={line.unread ? "⇧I" : "⇧U"}
      >
        <button
          type="button"
          aria-label={line.unread ? "Mark as read" : "Mark as unread"}
          className={iconButton}
          onClick={stop(() => props.onRead(line.unread))}
        >
          {line.unread ? <MailOpen size={15} /> : <Mail size={15} />}
        </button>
      </Tooltip>
      <Tooltip label={line.starred ? "Unstar" : "Star"} shortcut="S">
        <button
          type="button"
          aria-label={line.starred ? "Unstar" : "Star"}
          aria-pressed={line.starred}
          className={cn(iconButton, line.starred && "text-[var(--color-text-yellow,#cb912f)]")}
          onClick={stop(props.onStar)}
        >
          <Star size={15} className={cn(line.starred && "fill-current")} />
        </button>
      </Tooltip>
      <LabelMenu
        labels={props.boot.labels}
        has={new Set(line.labelIds)}
        onLabel={props.onLabel}
        trigger={
          <button type="button" aria-label="Labels" className={iconButton}>
            <Tag size={15} />
          </button>
        }
      />
    </div>
  );
}

function LabelMenu({
  labels,
  has,
  onLabel,
  trigger,
}: {
  labels: ReturnType<typeof useMailApp>["boot"]["labels"];
  has: Set<string>;
  onLabel: (id: string, on: boolean) => void;
  trigger: React.ReactNode;
}) {
  const { editLabel } = useMailApp();
  return (
    <Menu>
      <Tooltip label="Labels">
        <MenuTrigger asChild>{trigger}</MenuTrigger>
      </Tooltip>
      <MenuContent align="end" className="w-[220px]" onClick={(e) => e.stopPropagation()}>
        <MenuLabel>Labels</MenuLabel>
        {labels.length ? (
          labels.map((l) => (
            <MenuCheckboxItem
              key={l.id}
              checked={has.has(l.id)}
              onCheckedChange={(on) => onLabel(l.id, on)}
            >
              <span
                className="inline-flex h-[20px] max-w-[160px] items-center gap-1 truncate rounded-[4px] px-1.5 text-[13px] leading-none"
                style={{ background: chipVar(l.color), color: chipTextVar(l.color) }}
              >
                {l.auto ? <Sparkles size={10} className="shrink-0 opacity-70" /> : null}
                {l.name}
              </span>
            </MenuCheckboxItem>
          ))
        ) : (
          <p className="px-2 py-1 text-[13px] text-[var(--text-tertiary)]">No labels yet</p>
        )}
        <MenuSeparator />
        <MenuItem icon={<Tag size={14} />} onSelect={() => editLabel(null)}>
          New label
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

function BulkBar(props: {
  count: number;
  lines: MailLine[];
  labels: ReturnType<typeof useMailApp>["boot"]["labels"];
  allSelected: boolean;
  inbox: boolean;
  inTrash: boolean;
  onClear: () => void;
  onSelectAll: () => void;
  onArchive: () => void;
  onTrash: () => void;
  onRead: (read: boolean) => void;
  onLabel: (id: string, on: boolean) => void;
}) {
  const unread = props.lines.some((l) => l.unread);
  const common = new Set(
    props.labels
      .filter((l) => props.lines.every((x) => x.labelIds.includes(l.id)))
      .map((l) => l.id),
  );
  const button =
    "easel-hover inline-flex h-7 items-center gap-1.5 rounded-[6px] px-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]";
  return (
    <div className="easel-fade sticky top-0 z-10 -mx-1 mb-1 flex h-10 items-center gap-1 bg-[var(--bg-primary)] px-1">
      <button type="button" className={button} onClick={props.onClear} aria-label="Clear selection">
        <X size={14} />
      </button>
      <span className="mr-2 text-[13px] font-medium tabular-nums">{props.count} selected</span>
      {!props.allSelected ? (
        <button type="button" className={button} onClick={props.onSelectAll}>
          <Check size={14} /> Select all
        </button>
      ) : null}
      <span className="mx-1 h-4 w-px bg-[var(--border)]" aria-hidden />
      <button type="button" className={button} onClick={props.onArchive}>
        {props.inbox ? <Archive size={14} /> : <Inbox size={14} />}
        {props.inbox ? "Archive" : "Move to Inbox"}
      </button>
      <button type="button" className={button} onClick={props.onTrash}>
        <Trash2 size={14} /> {props.inTrash ? "Restore" : "Trash"}
      </button>
      <button type="button" className={button} onClick={() => props.onRead(unread)}>
        {unread ? <MailOpen size={14} /> : <Mail size={14} />}
        {unread ? "Mark read" : "Mark unread"}
      </button>
      <LabelMenu
        labels={props.labels}
        has={common}
        onLabel={props.onLabel}
        trigger={
          <button type="button" className={button}>
            <Tag size={14} /> Label
          </button>
        }
      />
    </div>
  );
}

const EMPTY: Partial<
  Record<NonNullable<ReturnType<typeof folderOf>>, { title: string; body: string }>
> = {
  inbox: { title: "You’re all caught up", body: "New mail lands here. Enjoy the quiet." },
  sent: { title: "Nothing sent yet", body: "Mail you send shows up here." },
  drafts: { title: "No drafts", body: "Unsent emails and scheduled sends wait here." },
  spam: { title: "No spam", body: "Mail your provider marks as junk shows up here." },
  trash: {
    title: "Trash is empty",
    body: "Deleted mail stays here until your provider clears it.",
  },
};

function EmptyFolder({ folder }: { folder: ReturnType<typeof folderOf> }) {
  const copy = (folder && EMPTY[folder]) ?? {
    title: "No emails in this view",
    body: "Change the view’s filters to bring mail in, or wait for new mail to arrive.",
  };
  return (
    <div className="flex flex-col items-center px-6 py-24 text-center">
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--bg-hover)] text-[var(--text-tertiary)]">
        {folder === "inbox" ? <Check size={18} /> : <Inbox size={18} />}
      </span>
      <p className="mt-3 text-[15px] font-medium">{copy.title}</p>
      <p className="mt-1 max-w-[320px] text-[13px] text-[var(--text-tertiary)]">{copy.body}</p>
    </div>
  );
}
