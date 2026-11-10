"use client";

import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type GridCursor, patchCursor } from "./cursor";
import type { Room, RoomPeer } from "./room";

const esc = (value: string) => (typeof CSS !== "undefined" ? CSS.escape(value) : value);

/** Where a cell or card lives in the DOM. Views mark their elements; this only reads them. */
export function findCell(
  container: HTMLElement,
  rowId: string,
  fieldId: string,
): HTMLElement | null {
  return container.querySelector<HTMLElement>(
    `[data-cell][data-row="${esc(rowId)}"][data-col="${esc(fieldId)}"]`,
  );
}

export function findCard(container: HTMLElement, rowId: string): HTMLElement | null {
  const id = esc(rowId);
  return container.querySelector<HTMLElement>(
    `[data-peer-row="${id}"], [data-marquee-id="${id}"], [data-row-id="${id}"]`,
  );
}

export type Flash = { id: string; rowId: string; fieldId?: string; color: string };

type Box = {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  label: string | null;
  flash: boolean;
  editing: boolean;
};

const sameBoxes = (a: Box[], b: Box[]) =>
  a.length === b.length &&
  a.every((box, i) => {
    const o = b[i]!;
    return (
      box.key === o.key &&
      box.x === o.x &&
      box.y === o.y &&
      box.w === o.w &&
      box.h === o.h &&
      box.label === o.label &&
      box.editing === o.editing
    );
  });

/** Pure: which elements a set of peers is pointing at (cell wins over card rows). */
export function targetsOf(peers: RoomPeer<GridCursor>[]) {
  const out: { key: string; peer: RoomPeer<GridCursor>; rowId: string; fieldId?: string }[] = [];
  for (const peer of peers) {
    const c = peer.cursor;
    if (!c) continue;
    if (c.cell?.rowId)
      out.push({
        key: `${peer.clientId}:${c.cell.rowId}:${c.cell.fieldId}`,
        peer,
        rowId: c.cell.rowId,
        fieldId: c.cell.fieldId,
      });
    else
      for (const rowId of c.rows ?? []) out.push({ key: `${peer.clientId}:${rowId}`, peer, rowId });
  }
  return out;
}

/**
 * A coloured outline and name tag on the cell (table) or card (board, gallery, list) that a
 * collaborator has selected or is editing, plus a brief tint on cells another person just
 * changed. The outlines are drawn in an overlay inside the container from the elements'
 * measured positions, so no view has to know about collaboration; they follow scrolling,
 * resizing and re-rendering.
 */
export function PeerSelections({
  room,
  containerRef,
  flashes = [],
}: {
  room: Room<GridCursor>;
  containerRef: RefObject<HTMLElement | null>;
  flashes?: Flash[];
}) {
  const [boxes, setBoxes] = useState<Box[]>([]);
  const latest = useRef({ peers: room.peers, flashes });
  latest.current = { peers: room.peers, flashes };
  const raf = useRef(0);

  const measure = useRef(() => {});
  measure.current = () => {
    raf.current = 0;
    const container = containerRef.current;
    if (!container) return;
    const base = container.getBoundingClientRect();
    const next: Box[] = [];
    const place = (el: HTMLElement | null, box: Omit<Box, "x" | "y" | "w" | "h">) => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) return;
      next.push({ ...box, x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height });
    };
    for (const t of targetsOf(latest.current.peers))
      place(
        t.fieldId
          ? (findCell(container, t.rowId, t.fieldId) ?? findCard(container, t.rowId))
          : findCard(container, t.rowId),
        {
          key: t.key,
          color: t.peer.user.color,
          label: t.peer.user.name,
          flash: false,
          editing: !!t.peer.cursor?.editing,
        },
      );
    for (const f of latest.current.flashes)
      place(
        f.fieldId
          ? (findCell(container, f.rowId, f.fieldId) ?? findCard(container, f.rowId))
          : findCard(container, f.rowId),
        {
          key: `flash:${f.id}`,
          color: f.color,
          label: null,
          flash: true,
          editing: false,
        },
      );
    setBoxes((prev) => (sameBoxes(prev, next) ? prev : next));
  };
  const schedule = () => {
    if (!raf.current) raf.current = requestAnimationFrame(() => measure.current());
  };

  useLayoutEffect(schedule, [room.peers, flashes]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new MutationObserver(schedule);
    observer.observe(container, { childList: true, subtree: true });
    const resize = new ResizeObserver(schedule);
    resize.observe(container);
    window.addEventListener("scroll", schedule, { passive: true, capture: true });
    window.addEventListener("resize", schedule);
    return () => {
      observer.disconnect();
      resize.disconnect();
      window.removeEventListener("scroll", schedule, { capture: true } as EventListenerOptions);
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(raf.current);
      raf.current = 0;
    };
  }, [containerRef]);

  return (
    <div
      aria-hidden
      data-collab-selections=""
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width: 0,
        height: 0,
        zIndex: 30,
        pointerEvents: "none",
      }}
    >
      {boxes.map((box) => (
        <div
          key={box.key}
          data-collab-box={box.flash ? "flash" : "peer"}
          className={box.flash ? "easel-collab-flash" : undefined}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: box.w,
            height: box.h,
            transform: `translate3d(${box.x}px, ${box.y}px, 0)`,
            transition: box.flash
              ? undefined
              : "transform 120ms ease-out, width 120ms, height 120ms",
            borderRadius: 4,
            ["--peer" as string]: box.color,
            ...(box.flash
              ? { background: box.color }
              : {
                  outline: `2px ${box.editing ? "solid" : "solid"} ${box.color}`,
                  outlineOffset: -1,
                  background: `color-mix(in srgb, ${box.color} ${box.editing ? 16 : 8}%, transparent)`,
                }),
          }}
        >
          {box.label ? (
            <span
              style={{
                position: "absolute",
                left: -1,
                top: -17,
                background: box.color,
                color: "#fff",
                fontSize: 10.5,
                fontWeight: 600,
                lineHeight: "15px",
                padding: "0 5px",
                borderRadius: "4px 4px 4px 0",
                whiteSpace: "nowrap",
                maxWidth: 140,
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {box.label}
              {box.editing ? " · editing" : ""}
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/**
 * Publishes the local selection into the room's cursor by reading what the views already put
 * in the DOM: the active table cell (`[data-cell][aria-selected=true]`, "editing" while a
 * field inside it has focus) and selected cards (`[data-selected]`). Events are throttled by
 * the room itself; this only watches clicks, keys and focus.
 */
export function useLocalSelection(
  room: Room<GridCursor>,
  containerRef: RefObject<HTMLElement | null>,
  extraRows: string[] = [],
  /** Changes when the container element is replaced (a view switch), so listeners rebind. */
  resetKey?: string | null,
) {
  const roomRef = useRef(room);
  roomRef.current = room;
  const extraKey = extraRows.join(",");
  const extra = useRef(extraRows);
  extra.current = extraRows;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const cell = container.querySelector<HTMLElement>('[data-cell][aria-selected="true"]');
      const focused = document.activeElement;
      const editing =
        !!cell &&
        !!focused &&
        cell.contains(focused) &&
        focused !== cell &&
        (focused instanceof HTMLInputElement ||
          focused instanceof HTMLTextAreaElement ||
          (focused as HTMLElement).isContentEditable);
      const rows = [
        ...container.querySelectorAll<HTMLElement>(
          "[data-selected='true'][data-marquee-id], [data-selected][data-marquee-id]",
        ),
      ]
        .map((el) => el.dataset.marqueeId!)
        .concat(extra.current);
      patchCursor(roomRef.current, {
        viewId: resetKey ?? undefined,
        cell:
          cell?.dataset.row && cell.dataset.col
            ? { rowId: cell.dataset.row, fieldId: cell.dataset.col }
            : undefined,
        editing: editing || undefined,
        rows: rows.length ? [...new Set(rows)] : undefined,
      });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    const events = ["pointerup", "keyup", "focusin", "focusout", "input"] as const;
    for (const type of events) container.addEventListener(type, schedule, true);
    const observer = new MutationObserver(schedule);
    observer.observe(container, {
      attributes: true,
      attributeFilter: ["aria-selected", "data-selected"],
      subtree: true,
    });
    schedule();
    return () => {
      for (const type of events) container.removeEventListener(type, schedule, true);
      observer.disconnect();
      cancelAnimationFrame(frame);
      patchCursor(roomRef.current, { cell: undefined, editing: undefined, rows: undefined });
    };
  }, [containerRef, extraKey, resetKey]);
}
