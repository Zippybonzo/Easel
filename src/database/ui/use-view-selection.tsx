"use client";

import { useToast } from "@/ui/toast";
import {
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { DatabaseStore } from "../store";
import type { PropertyDTO } from "../types";
import { inPopper, isTextField } from "../views/table/dom";
import { toggleRowSelection } from "../views/table/grid";
import { BulkActionBar } from "./bulk-actions";
import { useDatabase } from "./context";
import { orderedSelection } from "./marquee";
import type { RowAction } from "./row-operations";
import { domHitTest, pressedOn, stickyTopFor, useMarquee } from "./use-marquee";
import { useRowActions } from "./use-row-actions";

const EMPTY: ReadonlySet<string> = new Set();
// The bar's height plus its gap, so it sits fully in view when docked at the top.
const BAR_SPACE = 40;

// Cards and rows keep their own press (open, drag); empty space draws a rectangle.
const NO_MARQUEE = [
  "[data-marquee-id]",
  "[data-no-marquee]",
  "button",
  "a[href]",
  "input",
  "textarea",
  "select",
  "[role=checkbox]",
  "[contenteditable=true]",
].join(", ");

/**
 * Selection for the card and list layouts (board, gallery, list): the
 * drag-to-select rectangle over `[data-marquee-id]` elements, Cmd/Ctrl- and
 * Shift-click, Esc, Cmd/Ctrl+A, Delete, and the same bulk bar as the table.
 */
export function useViewSelection({
  store,
  rootRef,
  order,
  visible,
  anchorX,
  ready = true,
}: {
  store: DatabaseStore;
  rootRef: RefObject<HTMLElement | null>;
  /** Every selectable row id, in display order. */
  order: string[];
  /** The properties the layout shows, which get quick buttons on the bar. */
  visible: PropertyDTO[];
  /** A sideways-scrolling element the cards live in (the board). */
  anchorX?: () => HTMLElement | null;
  /** Whether the layout has rendered `rootRef`, e.g. not while it shows an empty state. */
  ready?: boolean;
}) {
  const { database, readOnly, rowById, writeCells } = useDatabase();
  const { toast } = useToast();
  const actions = useRowActions();
  const [selected, setSelected] = useState<ReadonlySet<string>>(EMPTY);
  const latest = useRef(selected);
  latest.current = selected;
  const anchor = useRef<string | null>(null);
  const orderRef = useRef(order);
  orderRef.current = order;

  const clear = useCallback(() => {
    if (latest.current.size) setSelected(EMPTY);
  }, []);
  const focus = () => rootRef.current?.focus({ preventScroll: true });

  useEffect(() => setSelected(EMPTY), [store.view?.id]);

  // Keeps the bar in view below the page's sticky topbar once the layout scrolls past it.
  const [stickyTop, setStickyTop] = useState(0);
  useLayoutEffect(() => {
    if (!ready || !rootRef.current) return;
    const root = rootRef.current;
    const measure = () => setStickyTop(stickyTopFor(root));
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [ready, rootRef]);

  useEffect(() => {
    setSelected((prev) => {
      if (!prev.size) return prev;
      const present = new Set(order);
      for (const id of prev)
        if (!present.has(id)) return new Set([...prev].filter((x) => present.has(x)));
      return prev;
    });
  }, [order]);

  useEffect(() => {
    const onDown = (e: globalThis.MouseEvent) => {
      const target = e.target as Element | null;
      if (!target || !latest.current.size || rootRef.current?.contains(target)) return;
      if (inPopper(target) || target.closest("[role=toolbar], [role=status]")) return;
      if (!e.shiftKey && !e.metaKey && !e.ctrlKey) setSelected(EMPTY);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [rootRef]);

  useEffect(() => {
    if (!selected.size) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (isTextField(document.activeElement) || inPopper(e.target as Element)) return;
      setSelected(EMPTY);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected.size]);

  useMarquee({
    rootRef,
    ready: !!database && ready,
    enabled: true,
    startsAt: (target) => !!rootRef.current && !pressedOn(target, rootRef.current, NO_MARQUEE),
    hitTest: (rect) => (rootRef.current ? domHitTest(rootRef.current, rect) : []),
    selection: () => latest.current,
    onChange: setSelected,
    onStart: focus,
    onCommit: () => {
      anchor.current = orderRef.current.find((id) => latest.current.has(id)) ?? null;
      focus();
    },
    onEmptyClick: clear,
    anchorX,
    scrollX: anchorX,
  });

  const ids = useMemo(() => orderedSelection(order, selected), [order, selected]);

  const remove = async () => {
    if (readOnly || !ids.length) return;
    if (await actions.remove(ids)) setSelected(EMPTY);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== rootRef.current) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "a") {
      e.preventDefault();
      setSelected(new Set(order));
    } else if (!mod && (e.key === "Delete" || e.key === "Backspace") && ids.length) {
      e.preventDefault();
      void remove();
    }
  };

  /**
   * Cmd/Ctrl-click toggles a card and Shift-click selects up to it; returns
   * whether the click was used, so the card skips opening.
   */
  const pick = useCallback(
    (e: MouseEvent, id: string): boolean => {
      const toggle = e.metaKey || e.ctrlKey;
      const extend = e.shiftKey && latest.current.size > 0;
      if (!toggle && !extend) {
        clear();
        return false;
      }
      e.preventDefault();
      e.stopPropagation();
      setSelected((prev) => toggleRowSelection(orderRef.current, prev, id, anchor.current, extend));
      anchor.current = id;
      rootRef.current?.focus({ preventScroll: true });
      return true;
    },
    [clear, rootRef],
  );

  const properties = useMemo(() => {
    const shown = new Set(visible.map((p) => p.id));
    return [...visible, ...(database?.properties ?? []).filter((p) => !shown.has(p.id))];
  }, [visible, database?.properties]);

  const bar = (
    <div
      className="pointer-events-none sticky z-30 h-0"
      style={{ top: stickyTop + BAR_SPACE }}
      data-no-marquee
    >
      <BulkActionBar
        ids={ids}
        rowById={rowById}
        visible={visible}
        properties={properties}
        readOnly={readOnly}
        onWrite={(patches) =>
          void writeCells(patches).catch((e: Error) =>
            toast(e.message || "Those rows could not be updated", { tone: "error" }),
          )
        }
        onRemoved={() => setSelected(EMPTY)}
        onClear={() => setSelected(EMPTY)}
        onSelectAll={() => setSelected(new Set(order))}
        className="pointer-events-auto absolute bottom-0 left-0 mb-1"
      />
    </div>
  );

  return {
    selected,
    bar,
    pick,
    getSelection: useCallback(() => [...latest.current], []),
    onRowsChanged: useCallback((changed: string[], _action: RowAction) => {
      setSelected((prev) => {
        if (!changed.some((id) => prev.has(id))) return prev;
        const next = new Set(prev);
        for (const id of changed) next.delete(id);
        return next;
      });
    }, []),
    rootProps: {
      tabIndex: -1,
      onKeyDown,
      "data-selecting": selected.size ? "" : undefined,
    },
  };
}
