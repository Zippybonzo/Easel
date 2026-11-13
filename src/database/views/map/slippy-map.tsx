"use client";

import { cn } from "@/lib/cn";
import { Minus, Plus } from "@/ui/icons";
import {
  type KeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { type Viewport, panBy, tileUrl, visibleTiles, zoomAt } from "./mercator";

const DRAG_THRESHOLD = 4;
const WHEEL_STEP = 90;
const WHEEL_COOLDOWN_MS = 140;
const KEY_PAN = 100;

function useDarkTiles() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const read = () => {
      const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg-primary").trim();
      const hex = bg.match(/^#([0-9a-f]{6})$/i)?.[1];
      const rgb = bg.match(/\d+/g)?.slice(0, 3).map(Number);
      const channels = hex
        ? [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
        : rgb?.length === 3
          ? rgb
          : null;
      setDark(!!channels && (channels[0]! + channels[1]! + channels[2]!) / 3 < 110);
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true });
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", read);
    return () => {
      observer.disconnect();
      media.removeEventListener("change", read);
    };
  }, []);
  return dark;
}

export function SlippyMap({
  viewport,
  onViewportChange,
  onResize,
  onBackgroundClick,
  className,
  children,
}: {
  viewport: Viewport | null;
  onViewportChange: (next: Viewport) => void;
  onResize: (width: number, height: number) => void;
  onBackgroundClick?: () => void;
  className?: string;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const latest = useRef({ viewport, onViewportChange });
  latest.current = { viewport, onViewportChange };
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({ moved: 0, pinch: 0, lastWheel: 0, wheelAcc: 0 });
  const [dragging, setDragging] = useState(false);
  const dark = useDarkTiles();
  const hintId = useId();

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      onResize(Math.round(entry.contentRect.width), Math.round(entry.contentRect.height));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [onResize]);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      const { viewport: vp, onViewportChange: change } = latest.current;
      if (!vp || (event.target as HTMLElement).closest("[data-map-scroll]")) return;
      event.preventDefault();
      const state = gesture.current;
      const now = performance.now();
      const delta = event.deltaMode === 1 ? event.deltaY * 32 : event.deltaY;
      state.wheelAcc += delta;
      if (Math.abs(state.wheelAcc) < WHEEL_STEP || now - state.lastWheel < WHEEL_COOLDOWN_MS)
        return;
      const rect = node.getBoundingClientRect();
      const direction = state.wheelAcc < 0 ? 1 : -1;
      state.wheelAcc = 0;
      state.lastWheel = now;
      change(zoomAt(vp, vp.zoom + direction, event.clientX - rect.left, event.clientY - rect.top));
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, []);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button, a, [data-map-control]")) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    gesture.current.moved = 0;
    const [a, b] = [...pointers.current.values()];
    gesture.current.pinch = a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const previous = pointers.current.get(event.pointerId);
    const vp = latest.current.viewport;
    if (!previous || !vp) return;
    const current = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, current);
    const state = gesture.current;

    if (pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      if (!a || !b || !state.pinch) return;
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const ratio = distance / state.pinch;
      if (ratio >= 1.5 || ratio <= 0.67) {
        const rect = event.currentTarget.getBoundingClientRect();
        latest.current.onViewportChange(
          zoomAt(
            vp,
            vp.zoom + (ratio > 1 ? 1 : -1),
            (a.x + b.x) / 2 - rect.left,
            (a.y + b.y) / 2 - rect.top,
          ),
        );
        state.pinch = distance;
        state.moved = Number.POSITIVE_INFINITY;
      }
      return;
    }

    const dx = current.x - previous.x;
    const dy = current.y - previous.y;
    state.moved += Math.abs(dx) + Math.abs(dy);
    if (state.moved < DRAG_THRESHOLD) return;
    if (!dragging) {
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
    }
    latest.current.onViewportChange(panBy(vp, dx, dy));
  };

  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.delete(event.pointerId);
    if (!pointers.current.size) {
      if (gesture.current.moved < DRAG_THRESHOLD && event.type === "pointerup")
        onBackgroundClick?.();
      setDragging(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const vp = latest.current.viewport;
    if (!vp || event.target !== event.currentTarget) return;
    const pan: Record<string, [number, number]> = {
      ArrowLeft: [KEY_PAN, 0],
      ArrowRight: [-KEY_PAN, 0],
      ArrowUp: [0, KEY_PAN],
      ArrowDown: [0, -KEY_PAN],
    };
    const step = pan[event.key];
    if (step) {
      event.preventDefault();
      latest.current.onViewportChange(panBy(vp, step[0], step[1]));
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      latest.current.onViewportChange(zoomAt(vp, vp.zoom + 1, vp.width / 2, vp.height / 2));
    } else if (event.key === "-") {
      event.preventDefault();
      latest.current.onViewportChange(zoomAt(vp, vp.zoom - 1, vp.width / 2, vp.height / 2));
    }
  };

  const zoomBy = (delta: number) => {
    const vp = latest.current.viewport;
    if (vp) onViewportChange(zoomAt(vp, vp.zoom + delta, vp.width / 2, vp.height / 2));
  };

  const tiles = viewport && viewport.width > 0 ? visibleTiles(viewport) : [];

  return (
    <div
      ref={ref}
      role="application"
      aria-label="Map"
      aria-describedby={hintId}
      {...{ tabIndex: 0 }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onKeyDown={onKeyDown}
      onDoubleClick={(event) => {
        const vp = latest.current.viewport;
        if (!vp || (event.target as HTMLElement).closest("button, a, [data-map-control]")) return;
        const rect = event.currentTarget.getBoundingClientRect();
        onViewportChange(
          zoomAt(vp, vp.zoom + 1, event.clientX - rect.left, event.clientY - rect.top),
        );
      }}
      className={cn(
        // The native focus ring: a ring utility is a box-shadow, which the card shadow overrode.
        "relative select-none overflow-hidden rounded-[12px] bg-[var(--bg-secondary)] focus-visible:outline-offset-2",
        dragging ? "cursor-grabbing" : "cursor-grab",
        className,
      )}
      style={{ touchAction: "none", boxShadow: "var(--shadow-card)" }}
    >
      <div
        className="absolute inset-0"
        style={
          dark
            ? { filter: "invert(1) hue-rotate(180deg) brightness(0.92) contrast(0.9)" }
            : undefined
        }
      >
        {tiles.map((tile) => (
          <img
            key={`${tile.z}/${tile.x}/${tile.y}/${tile.left}`}
            src={tileUrl(tile)}
            alt=""
            draggable={false}
            width={256}
            height={256}
            className="absolute max-w-none"
            style={{ left: tile.left, top: tile.top }}
            onError={(e) => {
              e.currentTarget.style.visibility = "hidden";
            }}
          />
        ))}
      </div>
      <span id={hintId} hidden>
        Arrow keys move the map, plus and minus zoom in and out.
      </span>
      {children}
      <div
        data-map-control
        className="absolute right-2 top-2 flex flex-col overflow-hidden rounded-[8px] bg-[var(--bg-primary)]"
        style={{ boxShadow: "var(--shadow-card)" }}
      >
        <button
          type="button"
          aria-label="Zoom in"
          onClick={() => zoomBy(1)}
          className="easel-hover flex h-8 w-8 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] focus-visible:outline-offset-[-2px] active:bg-[var(--bg-active)]"
        >
          <Plus size={15} />
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          onClick={() => zoomBy(-1)}
          className="easel-hover flex h-8 w-8 items-center justify-center border-t border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] focus-visible:outline-offset-[-2px] active:bg-[var(--bg-active)]"
        >
          <Minus size={15} />
        </button>
      </div>
      <a
        data-map-control
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noreferrer"
        className="absolute bottom-0 right-0 rounded-tl-[8px] bg-[var(--bg-primary)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)] opacity-90 hover:text-[var(--text-primary)]"
      >
        © OpenStreetMap contributors
      </a>
    </div>
  );
}
