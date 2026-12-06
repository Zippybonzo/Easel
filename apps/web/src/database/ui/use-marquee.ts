"use client";

import { registerMarqueeTarget } from "@/ui/marquee-targets";
import { type RefObject, useEffect, useRef } from "react";
import { type ScrollHost, isWindow, scrollParentOf } from "../views/table/dom";
import {
  type MarqueeMode,
  type Point,
  type Rect,
  autoScrollStep,
  clipRect,
  combineSelection,
  modeOf,
  passedThreshold,
  pickRects,
  reach,
  rectFromPoints,
  sameSelection,
} from "./marquee";

export type MarqueeOptions = {
  rootRef: RefObject<HTMLElement | null>;
  /** Re-run setup when this changes, e.g. once the view has rendered its root. */
  ready: boolean;
  enabled: boolean;
  /** Whether a press on this element, inside the root, starts a rectangle. */
  startsAt: (target: Element) => boolean;
  /** Ids under a rectangle in viewport coordinates. */
  hitTest: (rect: Rect) => string[];
  selection: () => ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  /** The rectangle appeared (after the movement threshold). */
  onStart?: () => void;
  onCommit?: () => void;
  /** A plain click on empty space that did not become a drag. */
  onEmptyClick?: () => void;
  /** A horizontally scrolling element whose content the rectangle is pinned to. */
  anchorX?: () => HTMLElement | null;
  /** An element to scroll sideways when the pointer nears its edges. */
  scrollX?: () => HTMLElement | null;
};

type Drag = {
  pointerId: number;
  origin: Point;
  pointer: Point;
  start: Point;
  mode: MarqueeMode;
  active: boolean;
  base: Set<string>;
  original: Set<string>;
  last: Set<string>;
  host: ScrollHost;
  inset: number;
  anchor: HTMLElement | null;
  xHost: HTMLElement | null;
};

const TOP_TOLERANCE = 16;
const MARGIN = "[data-database-surface]";

// The press a marquee already took, so a second view on the page leaves it alone.
let claimedEvent: Event | null = null;

function viewport(host: ScrollHost, inset = 0): Rect {
  if (isWindow(host)) return { left: 0, top: inset, right: innerWidth, bottom: innerHeight };
  const box = host.getBoundingClientRect();
  const left = box.left + host.clientLeft;
  const top = box.top + host.clientTop;
  return {
    left,
    top: top + inset,
    right: left + host.clientWidth,
    bottom: top + host.clientHeight,
  };
}

function stickyInset(host: ScrollHost) {
  if (isWindow(host)) return 0;
  const first = host.firstElementChild;
  if (!(first instanceof HTMLElement) || getComputedStyle(first).position !== "sticky") return 0;
  return first.getBoundingClientRect().height;
}

/** Height of the sticky bar (the page topbar) at the top of the element's scroller. */
export const stickyTopFor = (element: HTMLElement) => stickyInset(scrollParentOf(element));

const scrollTopOf = (host: ScrollHost) => (isWindow(host) ? window.scrollY : host.scrollTop);
const scrollLeftOf = (host: ScrollHost) => (isWindow(host) ? window.scrollX : host.scrollLeft);

function inScrollbar(host: ScrollHost, x: number, y: number) {
  if (isWindow(host)) return x >= document.documentElement.clientWidth;
  const box = viewport(host);
  return x >= box.right || y >= box.bottom;
}

/**
 * Whether a press on an ancestor of the view (the page margin, the space below
 * the last row) should draw a rectangle for it. Inside a page editor the
 * editor's own block marquee owns the margins and hands rows over through
 * `marquee-targets`, so only the database's own empty space counts there.
 */
export function claimsOutside(root: HTMLElement, target: Element, point: Point): boolean {
  if (target === root || !target.contains(root)) return false;
  const surface = root.closest(MARGIN);
  if (root.closest(".bn-editor") && !surface?.contains(target)) return false;
  return point.y >= root.getBoundingClientRect().top - TOP_TOLERANCE;
}

/**
 * Whether a press inside `root` lands on something matching `selector` that
 * belongs to the view, ignoring matches around it (an editor that embeds the
 * database is itself `[contenteditable]`).
 */
export function pressedOn(target: Element, root: Element, selector: string): boolean {
  const hit = target.closest(selector);
  return !!hit && root.contains(hit);
}

/** Ids of `[data-marquee-id]` elements under a rectangle, reaching in from the margins. */
export function domHitTest(root: HTMLElement, rect: Rect): string[] {
  const box = root.getBoundingClientRect();
  const items: { id: string; rect: Rect }[] = [];
  for (const node of root.querySelectorAll<HTMLElement>("[data-marquee-id]")) {
    const id = node.dataset.marqueeId;
    if (id) items.push({ id, rect: node.getBoundingClientRect() });
  }
  return pickRects(items, reach(rect, box));
}

/**
 * Drag-to-select for a database view: pressing on empty space and dragging
 * draws the blue rectangle, selecting what it covers as it goes. The view
 * supplies the hit test, so a virtualised table can answer from its row
 * offsets instead of the rows that happen to be mounted.
 */
export function useMarquee(options: MarqueeOptions) {
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    const root = latest.current.rootRef.current;
    if (!root || !options.enabled) return;
    const html = document.documentElement;
    let drag: Drag | null = null;
    let frame = 0;
    let overlay: HTMLDivElement | null = null;
    let delegated: { original: Set<string>; base: Set<string>; last: Set<string> } | null = null;

    const offsetX = (current: Drag) =>
      current.anchor ? current.anchor.scrollLeft : scrollLeftOf(current.host);

    const emit = (current: { last: Set<string> }, next: Set<string>) => {
      if (sameSelection(next, current.last)) return;
      current.last = next;
      latest.current.onChange(next);
    };

    function update(current: Drag, scroll: boolean) {
      const view = viewport(current.host, current.inset);
      let scrolled = false;
      if (scroll) {
        const dy = autoScrollStep(current.pointer.y, view.top, view.bottom);
        if (dy) {
          const before = scrollTopOf(current.host);
          if (isWindow(current.host)) window.scrollBy({ top: dy });
          else current.host.scrollTop = before + dy;
          scrolled ||= scrollTopOf(current.host) !== before;
        }
        const xHost = current.xHost;
        if (xHost && xHost.scrollWidth > xHost.clientWidth) {
          const box = xHost.getBoundingClientRect();
          const x = current.pointer.x;
          let dx = 0;
          if (x >= box.left - 8 && x <= box.right + 8) dx = autoScrollStep(x, box.left, box.right);
          // Only scroll towards where the pointer is heading, so a drag down the
          // sticky gutter does not drag the columns back to the start.
          if ((dx < 0 && x >= current.origin.x) || (dx > 0 && x <= current.origin.x)) dx = 0;
          if (dx) {
            const before = xHost.scrollLeft;
            xHost.scrollLeft = before + dx;
            scrolled ||= xHost.scrollLeft !== before;
          }
        }
      }
      const sx = offsetX(current);
      const sy = scrollTopOf(current.host);
      const content = rectFromPoints(current.start, {
        x: current.pointer.x + sx,
        y: current.pointer.y + sy,
      });
      const rect = {
        left: content.left - sx,
        right: content.right - sx,
        top: content.top - sy,
        bottom: content.bottom - sy,
      };
      if (overlay) {
        const shown = clipRect(rect, view);
        overlay.hidden = !shown;
        if (shown) {
          overlay.style.left = `${shown.left}px`;
          overlay.style.top = `${shown.top}px`;
          overlay.style.width = `${shown.right - shown.left}px`;
          overlay.style.height = `${shown.bottom - shown.top}px`;
        }
      }
      emit(current, combineSelection(current.base, latest.current.hitTest(rect), current.mode));
      return scrolled;
    }

    function tick() {
      frame = 0;
      if (drag?.active && update(drag, true)) schedule();
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(tick);
    }

    const preventSelect = (event: Event) => event.preventDefault();
    const onScroll = () => {
      if (drag?.active) schedule();
    };

    function stop() {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", cancel);
      document.removeEventListener("selectstart", preventSelect, true);
      if (drag) {
        const host = drag.host;
        (isWindow(host) ? window : host).removeEventListener("scroll", onScroll);
        drag.xHost?.removeEventListener("scroll", onScroll);
        drag.anchor?.removeEventListener("scroll", onScroll);
        if (drag.active) html.removeAttribute("data-easel-marquee");
      }
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      overlay?.remove();
      overlay = null;
      drag = null;
    }

    function cancel() {
      const current = drag;
      stop();
      if (current?.active) latest.current.onChange(new Set(current.original));
    }

    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }

    function activate(current: Drag) {
      if (html.hasAttribute("data-easel-marquee")) {
        stop();
        return false;
      }
      current.active = true;
      current.inset = stickyInset(current.host);
      html.setAttribute("data-easel-marquee", "box");
      window.getSelection()?.removeAllRanges();
      document.addEventListener("selectstart", preventSelect, true);
      window.addEventListener("keydown", onKey, true);
      window.addEventListener("blur", cancel);
      (isWindow(current.host) ? window : current.host).addEventListener("scroll", onScroll, {
        passive: true,
      });
      current.xHost?.addEventListener("scroll", onScroll, { passive: true });
      if (current.anchor && current.anchor !== current.xHost)
        current.anchor.addEventListener("scroll", onScroll, { passive: true });
      overlay = document.createElement("div");
      overlay.className = "easel-marquee-box";
      overlay.setAttribute("aria-hidden", "true");
      overlay.hidden = true;
      document.body.appendChild(overlay);
      latest.current.onStart?.();
      return true;
    }

    function onMove(event: PointerEvent) {
      const current = drag;
      if (!current || event.pointerId !== current.pointerId) return;
      current.pointer = { x: event.clientX, y: event.clientY };
      if (!current.active) {
        if (!passedThreshold(current.origin, current.pointer)) return;
        if (!activate(current)) return;
      }
      event.preventDefault();
      schedule();
    }

    function onUp(event: PointerEvent) {
      const current = drag;
      if (!current || event.pointerId !== current.pointerId) return;
      if (!current.active) {
        stop();
        if (current.mode === "replace") latest.current.onEmptyClick?.();
        return;
      }
      current.pointer = { x: event.clientX, y: event.clientY };
      update(current, false);
      stop();
      const swallow = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      latest.current.onCommit?.();
    }

    function onPointerDown(event: PointerEvent) {
      if (drag || claimedEvent === event) return;
      if (event.button !== 0 || event.pointerType === "touch" || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element) || !latest.current.enabled) return;
      const point = { x: event.clientX, y: event.clientY };
      const inside = root!.contains(target);
      if (inside ? !latest.current.startsAt(target) : !claimsOutside(root!, target, point)) return;
      const host = scrollParentOf(root!);
      if (!inside && inScrollbar(host, point.x, point.y)) return;
      claimedEvent = event;
      const selection = new Set(latest.current.selection());
      const mode = modeOf(event);
      const anchor = latest.current.anchorX?.() ?? null;
      drag = {
        pointerId: event.pointerId,
        origin: point,
        pointer: point,
        start: {
          x: point.x + (anchor ? anchor.scrollLeft : scrollLeftOf(host)),
          y: point.y + scrollTopOf(host),
        },
        mode,
        active: false,
        base: mode === "replace" ? new Set() : selection,
        original: selection,
        last: selection,
        host,
        inset: 0,
        anchor,
        xHost: latest.current.scrollX?.() ?? null,
      };
      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", onUp, true);
      window.addEventListener("pointercancel", cancel, true);
    }

    const unregister = registerMarqueeTarget({
      element: root,
      claims: (point, target) => latest.current.enabled && claimsOutside(root, target, point),
      preview: (rect, additive) => {
        if (!delegated) {
          const current = new Set(latest.current.selection());
          delegated = { original: current, base: additive ? current : new Set(), last: current };
          latest.current.onStart?.();
        }
        emit(
          delegated,
          combineSelection(
            delegated.base,
            latest.current.hitTest(rect),
            additive ? "add" : "replace",
          ),
        );
      },
      commit: () => {
        if (!delegated) return;
        delegated = null;
        latest.current.onCommit?.();
      },
      cancel: () => {
        if (!delegated) return;
        const { original } = delegated;
        delegated = null;
        latest.current.onChange(new Set(original));
      },
    });

    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      unregister();
      stop();
    };
  }, [options.enabled, options.ready]);
}
