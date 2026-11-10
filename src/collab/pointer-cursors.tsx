"use client";

import { type RefObject, useCallback, useEffect, useMemo, useRef } from "react";
import { type GridCursor, innerScroll, patchCursor } from "./cursor";
import type { Room, RoomPeer } from "./room";
import { createSmoother } from "./smoothing";

type PointerPeer = { peer: RoomPeer<GridCursor>; x: number; y: number };

const pointerOf = (peer: RoomPeer<GridCursor>): PointerPeer | null => {
  const c = peer.cursor;
  return c && typeof c.x === "number" && typeof c.y === "number" ? { peer, x: c.x, y: c.y } : null;
};

/**
 * Animates remote pointers. Returns a ref callback per peer; positions are written straight to
 * the DOM on requestAnimationFrame (no React render per frame) and the loop sleeps once every
 * cursor has settled, waking again on the next sample or when one is due to fade.
 */
export function useSmoothedPeers(peers: RoomPeer<GridCursor>[]) {
  const smoother = useRef(createSmoother()).current;
  const nodes = useRef(new Map<number, HTMLElement>());
  const frame = useRef(0);
  const wake = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loop = useRef<() => void>(() => {});

  const paint = useCallback(
    (now: number): boolean => {
      let moving = false;
      for (const [id, s] of smoother.tick(now)) {
        const node = nodes.current.get(id);
        if (node) {
          node.style.transform = `translate3d(${s.x}px, ${s.y}px, 0)`;
          node.style.opacity = String(s.opacity);
          node.style.visibility = s.opacity <= 0 ? "hidden" : "visible";
        }
        if (!s.settled) moving = true;
      }
      return moving;
    },
    [smoother],
  );

  loop.current = () => {
    frame.current = 0;
    const now = performance.now();
    if (paint(now)) frame.current = requestAnimationFrame(() => loop.current());
    else {
      smoother.resetClock();
      const fade = smoother.nextFadeIn(now);
      if (wake.current) clearTimeout(wake.current);
      wake.current = fade === null ? null : setTimeout(kick, Math.max(16, fade));
    }
  };
  const kick = useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(() => loop.current());
  }, []);

  useEffect(() => {
    const now = performance.now();
    const present = new Set<number>();
    for (const peer of peers) {
      const pointer = pointerOf(peer);
      if (!pointer) continue;
      present.add(peer.clientId);
      smoother.setTarget(peer.clientId, { x: pointer.x, y: pointer.y }, now);
    }
    smoother.retain(present);
    kick();
  }, [peers, smoother, kick]);

  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      if (wake.current) clearTimeout(wake.current);
    },
    [],
  );

  const register = useCallback(
    (clientId: number) => (node: HTMLElement | null) => {
      if (node) {
        nodes.current.set(clientId, node);
        kick();
      } else nodes.current.delete(clientId);
    },
    [kick],
  );
  return { register };
}

/**
 * Free-floating named mouse cursors over a scroll container, in the container's content
 * coordinates: a pointer is stored as its offset from the container's top-left corner, and
 * the layer lives inside the container, so peers with different scroll positions or window
 * widths still point at the same place in the content. Render it inside the container (which
 * must be `position: relative`). It also publishes the local pointer into the room's cursor
 * (`x`, `y`), which the room coalesces to one message per 100ms and withholds while alone.
 */
export function PointerCursors({
  room,
  containerRef,
  viewId,
}: {
  room: Room<GridCursor>;
  containerRef: RefObject<HTMLElement | null>;
  /** The view this container shows. Peers looking at another view have no pointer here. */
  viewId?: string | null;
}) {
  const here = useMemo(
    () => (viewId ? room.peers.filter((peer) => peer.cursor?.viewId === viewId) : room.peers),
    [room.peers, viewId],
  );
  const { register } = useSmoothedPeers(here);
  const pointers = useMemo(() => here.map(pointerOf).filter((p): p is PointerPeer => !!p), [here]);
  const roomRef = useRef(room);
  roomRef.current = room;
  const layerRef = useRef<HTMLDivElement | null>(null);

  // A passive effect: the container's ref is attached after its children's layout effects.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const rect = container.getBoundingClientRect();
      const inner = innerScroll(container);
      patchCursor(roomRef.current, {
        viewId: viewId ?? undefined,
        x: Math.round(
          event.clientX - rect.left - container.clientLeft + container.scrollLeft + inner.x,
        ),
        y: Math.round(
          event.clientY - rect.top - container.clientTop + container.scrollTop + inner.y,
        ),
      });
    };
    // Remote positions are in the inner scroller's content coordinates; shifting the whole
    // layer by the local scroll offset keeps them on the content as it scrolls.
    const follow = () => {
      const layer = layerRef.current;
      if (!layer) return;
      const inner = innerScroll(container);
      layer.style.transform = `translate3d(${-inner.x}px, ${-inner.y}px, 0)`;
    };
    follow();
    container.addEventListener("scroll", follow, { passive: true, capture: true });
    const onLeave = () => patchCursor(roomRef.current, { x: undefined, y: undefined });
    container.addEventListener("pointermove", onMove, { passive: true });
    container.addEventListener("pointerleave", onLeave, { passive: true });
    return () => {
      container.removeEventListener("scroll", follow, { capture: true } as EventListenerOptions);
      container.removeEventListener("pointermove", onMove);
      container.removeEventListener("pointerleave", onLeave);
      patchCursor(roomRef.current, { x: undefined, y: undefined });
    };
  }, [containerRef, viewId]);

  return (
    <div
      ref={layerRef}
      aria-hidden
      data-collab-pointers=""
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width: 0,
        height: 0,
        zIndex: 40,
        pointerEvents: "none",
      }}
    >
      {pointers.map(({ peer }) => (
        <div
          key={peer.clientId}
          ref={register(peer.clientId)}
          data-collab-pointer={peer.user.id}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            willChange: "transform",
            visibility: "hidden",
          }}
        >
          <svg
            width="16"
            height="20"
            viewBox="0 0 16 20"
            style={{ display: "block", filter: "drop-shadow(0 1px 2px rgba(0,0,0,.35))" }}
          >
            <path
              d="M1 1l5.2 15.2 2.3-6.1 6.2-2.4z"
              fill={peer.user.color}
              stroke="#fff"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
          </svg>
          <span
            style={{
              position: "absolute",
              left: 12,
              top: 14,
              background: peer.user.color,
              color: "#fff",
              fontSize: 11,
              fontWeight: 600,
              lineHeight: "16px",
              padding: "1px 6px",
              borderRadius: 6,
              whiteSpace: "nowrap",
              boxShadow: "0 1px 3px rgba(0,0,0,.25)",
              maxWidth: 160,
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {peer.user.name}
          </span>
        </div>
      ))}
    </div>
  );
}
