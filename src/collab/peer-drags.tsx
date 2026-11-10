"use client";

import { type RefObject, useEffect, useMemo, useRef } from "react";
import { type GridCursor, innerScroll, patchCursor } from "./cursor";
import type { Room } from "./room";

const DRAG_EVENT = "easel:collab-drag";

type DragRect = { left: number; top: number; width: number; height: number };
type LocalDrag = { rowId: string; title: string; rect: DragRect } | null;

/**
 * Called by a view while one of its cards is being dragged (and with `null` when the drag
 * ends). The view only says what it knows, a row and its on-screen rectangle; the event
 * bubbles to the surface, which owns the room and turns it into shared coordinates.
 */
export function announceDrag(from: HTMLElement | null, drag: LocalDrag): void {
  from?.dispatchEvent(new CustomEvent<LocalDrag>(DRAG_EVENT, { detail: drag, bubbles: true }));
}

const esc = (value: string) => (typeof CSS !== "undefined" ? CSS.escape(value) : value);

/**
 * Cards other people are dragging, drawn as a tilted copy that follows their hand, with the
 * card's resting place dimmed. Positions arrive about ten times a second; a linear transition
 * of the same length joins them into continuous motion. Render inside the same `relative`
 * container as the pointers.
 */
export function PeerDrags({
  room,
  containerRef,
  viewId,
}: {
  room: Room<GridCursor>;
  containerRef: RefObject<HTMLElement | null>;
  viewId?: string | null;
}) {
  const roomRef = useRef(room);
  roomRef.current = room;
  const layerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onDrag = (event: Event) => {
      const drag = (event as CustomEvent<LocalDrag>).detail;
      if (!drag) {
        patchCursor(roomRef.current, { drag: undefined });
        return;
      }
      const rect = container.getBoundingClientRect();
      const inner = innerScroll(container);
      patchCursor(roomRef.current, {
        viewId: viewId ?? undefined,
        drag: {
          rowId: drag.rowId,
          title: drag.title.slice(0, 120),
          x: Math.round(drag.rect.left - rect.left - container.clientLeft + inner.x),
          y: Math.round(drag.rect.top - rect.top - container.clientTop + inner.y),
          w: Math.round(drag.rect.width),
          h: Math.round(drag.rect.height),
        },
      });
    };
    const follow = () => {
      const layer = layerRef.current;
      if (!layer) return;
      const inner = innerScroll(container);
      layer.style.transform = `translate3d(${-inner.x}px, ${-inner.y}px, 0)`;
    };
    follow();
    container.addEventListener(DRAG_EVENT, onDrag);
    container.addEventListener("scroll", follow, { passive: true, capture: true });
    return () => {
      container.removeEventListener(DRAG_EVENT, onDrag);
      container.removeEventListener("scroll", follow, { capture: true } as EventListenerOptions);
      patchCursor(roomRef.current, { drag: undefined });
    };
  }, [containerRef, viewId]);

  const drags = useMemo(
    () =>
      room.peers.flatMap((peer) => {
        const drag = peer.cursor?.drag;
        return drag && (!viewId || peer.cursor?.viewId === viewId) ? [{ peer, drag }] : [];
      }),
    [room.peers, viewId],
  );

  return (
    <div
      ref={layerRef}
      aria-hidden
      data-collab-drags=""
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width: 0,
        height: 0,
        zIndex: 35,
        pointerEvents: "none",
      }}
    >
      {drags.length ? (
        <style>
          {drags
            .map(
              ({ drag }) =>
                `[data-peer-row="${esc(drag.rowId)}"],[data-marquee-id="${esc(drag.rowId)}"]{opacity:.35;transition:opacity 120ms}`,
            )
            .join("")}
        </style>
      ) : null}
      {drags.map(({ peer, drag }) => (
        <div
          key={peer.clientId}
          data-collab-drag={drag.rowId}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: drag.w,
            minHeight: Math.min(drag.h, 120),
            transform: `translate3d(${drag.x}px, ${drag.y}px, 0) rotate(2deg)`,
            transition: "transform 110ms linear",
            willChange: "transform",
            borderRadius: 8,
            background: "var(--bg-primary)",
            boxShadow: `0 0 0 2px ${peer.user.color}, var(--shadow-popover)`,
            padding: "8px 10px",
            fontSize: 14,
            fontWeight: 500,
            color: "var(--text-primary)",
            overflow: "visible",
          }}
        >
          <span
            style={{
              position: "absolute",
              left: -2,
              top: -18,
              background: peer.user.color,
              color: "#fff",
              fontSize: 10.5,
              fontWeight: 600,
              lineHeight: "15px",
              padding: "0 5px",
              borderRadius: "4px 4px 4px 0",
              whiteSpace: "nowrap",
            }}
          >
            {peer.user.name} · moving
          </span>
          <span
            style={{
              display: "block",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {drag.title || "Untitled"}
          </span>
        </div>
      ))}
    </div>
  );
}
