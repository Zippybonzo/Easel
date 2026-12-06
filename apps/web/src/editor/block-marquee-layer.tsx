"use client";

import { type MarqueeTarget, claimingTarget, targetInside } from "@/ui/marquee-targets";
import type { EditorView } from "@tiptap/pm/view";
import { useEffect } from "react";
import {
  type MarqueeBounds,
  type MarqueePoint,
  type MarqueeRow,
  autoScrollStep,
  blockSelectionIds,
  clearBlockSelection,
  commitBlockSelection,
  leavesBlock,
  pickBlocks,
  previewBlockSelection,
  reachContent,
  rectFromPoints,
  sameIds,
} from "./block-marquee";
import { liveView } from "./live-view";

const DRAG_THRESHOLD = 4;
const TOP_TOLERANCE = 16;
const BLOCK = '[data-node-type="blockContainer"][data-id]';
const COLUMN = '[data-node-type="column"]';
const MENUS = '[data-radix-popper-content-wrapper], [role="menu"], [role="listbox"]';
const DRAG_HANDLE = '.bn-side-menu [draggable="true"]';
const TEXT_EXEMPT = 'a[href], button, input, textarea, select, [contenteditable="false"]';

type Measured = { rows: MarqueeRow[]; bounds: MarqueeBounds };

type Drag = {
  mode: "box" | "text";
  anchor: string | null;
  pointerId: number;
  container: HTMLElement;
  origin: MarqueePoint;
  start: MarqueePoint;
  pointer: MarqueePoint;
  active: boolean;
  inset: number;
  measured: Measured | null;
  ids: string[];
  additive: boolean;
  /** An inline database the rectangle is selecting rows in instead of blocks. */
  delegate: MarqueeTarget | null;
};

function scrollContainerOf(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (node.tagName === "MAIN") return node;
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === "auto" || overflow === "scroll") return node;
  }
  return null;
}

function inScrollbar(container: HTMLElement, x: number, y: number) {
  const box = container.getBoundingClientRect();
  return (
    x >= box.left + container.clientLeft + container.clientWidth ||
    y >= box.top + container.clientTop + container.clientHeight
  );
}

function stickyInset(container: HTMLElement) {
  const first = container.firstElementChild;
  if (!(first instanceof HTMLElement) || getComputedStyle(first).position !== "sticky") return 0;
  return first.getBoundingClientRect().height;
}

function measureRows(root: HTMLElement, dx: number, dy: number): Measured {
  const lanes = new Map<Element, DOMRect>();
  const lane = (element: Element) => {
    let rect = lanes.get(element);
    if (!rect) {
      rect = element.getBoundingClientRect();
      lanes.set(element, rect);
    }
    return rect;
  };
  const rows: MarqueeRow[] = [];
  for (const block of root.querySelectorAll<HTMLElement>(BLOCK)) {
    const id = block.dataset.id;
    if (!id || block.closest(".bn-editor") !== root) continue;
    const rect = (block.firstElementChild ?? block).getBoundingClientRect();
    if (!rect.width && !rect.height) continue;
    const column = block.closest(COLUMN);
    const bounds = lane(column && root.contains(column) ? column : root);
    const parent = block.parentElement?.closest<HTMLElement>(BLOCK);
    rows.push({
      id,
      parent: parent && root.contains(parent) ? (parent.dataset.id ?? null) : null,
      left: bounds.left + dx,
      right: bounds.right + dx,
      top: rect.top + dy,
      bottom: rect.bottom + dy,
    });
  }
  const bounds = lane(root);
  return { rows, bounds: { left: bounds.left + dx, right: bounds.right + dx } };
}

function keepsSelection(editor: any, view: EditorView, target: Element, event: PointerEvent) {
  if (target.closest(MENUS)) return true;
  if (target.closest(DRAG_HANDLE)) {
    const id = editor.sideMenu?.view?.state?.block?.id;
    if (typeof id !== "string") return true;
    const block = view.dom.querySelector(
      `[data-node-type="blockContainer"][data-id="${CSS.escape(id)}"]`,
    );
    return !!block?.closest(".easel-block-selected");
  }
  if (event.button === 2 || event.ctrlKey) {
    const selected = target.closest(".easel-block-selected");
    return !!selected && view.dom.contains(selected);
  }
  const container = scrollContainerOf(view.dom);
  return (
    !!container && target === container && inScrollbar(container, event.clientX, event.clientY)
  );
}

export function BlockMarqueeLayer({ editor }: { editor: any }) {
  useEffect(() => {
    const overlay = document.createElement("div");
    overlay.className = "easel-marquee-box";
    overlay.hidden = true;
    overlay.setAttribute("aria-hidden", "true");
    document.body.appendChild(overlay);

    let drag: Drag | null = null;
    let frame = 0;
    let commitTimer = 0;

    function update(current: Drag, scroll: boolean) {
      const view = liveView(editor);
      if (!view) return false;
      const container = current.container;
      const box = container.getBoundingClientRect();
      const top = box.top + container.clientTop + current.inset;
      const bottom = box.top + container.clientTop + container.clientHeight;
      const step =
        scroll && current.mode === "box" ? autoScrollStep(current.pointer.y, top, bottom) : 0;
      const before = container.scrollTop;
      if (step) container.scrollTop = before + step;
      const scrolled = container.scrollTop !== before;
      const dx = container.scrollLeft - box.left;
      const dy = container.scrollTop - box.top;
      if (!current.measured) current.measured = measureRows(view.dom, dx, dy);
      const rect = rectFromPoints(current.start, {
        x: current.pointer.x + dx,
        y: current.pointer.y + dy,
      });
      const left = Math.max(rect.left - dx, box.left + container.clientLeft);
      const right = Math.min(
        rect.right - dx,
        box.left + container.clientLeft + container.clientWidth,
      );
      const visibleTop = Math.max(rect.top - dy, top);
      const visibleBottom = Math.min(rect.bottom - dy, bottom);
      if (current.mode === "box") {
        overlay.hidden = right <= left || visibleBottom <= visibleTop;
        overlay.style.left = `${left}px`;
        overlay.style.top = `${visibleTop}px`;
        overlay.style.width = `${Math.max(0, right - left)}px`;
        overlay.style.height = `${Math.max(0, visibleBottom - visibleTop)}px`;
      }
      let ids =
        current.mode === "box" || leavesBlock(current.measured.rows, rect, current.anchor)
          ? pickBlocks(current.measured.rows, rect, current.measured.bounds)
          : [];
      // A rectangle over nothing but an inline database selects its rows, as
      // long as it stays there; reaching other blocks selects blocks again.
      const block =
        current.mode === "box" && ids.length === 1
          ? view.dom.querySelector(`${BLOCK}[data-id="${CSS.escape(ids[0]!)}"]`)
          : null;
      const delegate = block ? targetInside(block) : null;
      if (current.delegate && current.delegate !== delegate) current.delegate.cancel();
      current.delegate = delegate;
      if (delegate) {
        const reached = reachContent(rect, current.measured.bounds);
        delegate.preview(
          {
            left: reached.left - dx,
            right: reached.right - dx,
            top: reached.top - dy,
            bottom: reached.bottom - dy,
          },
          current.additive,
        );
        ids = [];
      }
      if (!sameIds(ids, current.ids)) {
        current.ids = ids;
        previewBlockSelection(view, ids);
      }
      return scrolled;
    }

    function tick() {
      frame = 0;
      if (drag?.active && update(drag, true)) schedule();
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(tick);
    }

    function preventSelect(event: Event) {
      event.preventDefault();
    }

    function onScroll() {
      if (!drag?.active) return;
      drag.measured = null;
      schedule();
    }

    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || (drag?.mode === "text" && !drag.ids.length)) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }

    function stop() {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", cancel);
      document.removeEventListener("selectstart", preventSelect, true);
      drag?.container.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      overlay.hidden = true;
      document.documentElement.removeAttribute("data-easel-marquee");
      drag = null;
    }

    function cancel() {
      const current = drag;
      stop();
      current?.delegate?.cancel();
      const view = liveView(editor);
      if (current?.active && view) clearBlockSelection(view);
    }

    function activate(current: Drag) {
      current.active = true;
      current.inset = stickyInset(current.container);
      document.documentElement.setAttribute("data-easel-marquee", current.mode);
      if (current.mode === "box") {
        window.getSelection()?.removeAllRanges();
        document.addEventListener("selectstart", preventSelect, true);
      }
      window.addEventListener("keydown", onKey, true);
      window.addEventListener("blur", cancel);
      current.container.addEventListener("scroll", onScroll, { passive: true });
    }

    function onMove(event: PointerEvent) {
      const current = drag;
      if (!current || event.pointerId !== current.pointerId) return;
      current.pointer = { x: event.clientX, y: event.clientY };
      if (!current.active) {
        const distance = Math.hypot(
          event.clientX - current.origin.x,
          event.clientY - current.origin.y,
        );
        if (distance <= DRAG_THRESHOLD) return;
        activate(current);
      }
      schedule();
    }

    function onUp(event: PointerEvent) {
      const current = drag;
      if (!current || event.pointerId !== current.pointerId) return;
      if (current.active) {
        current.pointer = { x: event.clientX, y: event.clientY };
        update(current, false);
      }
      stop();
      current.delegate?.commit();
      if (!current.active || (current.mode === "text" && !current.ids.length)) return;
      const ids = current.ids;
      window.clearTimeout(commitTimer);
      commitTimer = window.setTimeout(() => {
        const view = liveView(editor);
        if (view) commitBlockSelection(view, ids);
      }, 0);
    }

    function textAnchor(view: EditorView, event: PointerEvent, target: Element) {
      if (event.shiftKey || event.detail > 1) return undefined;
      const exempt = target.closest(TEXT_EXEMPT);
      if (exempt && view.dom.contains(exempt)) return undefined;
      const block = target.closest<HTMLElement>(BLOCK);
      return block && block.closest(".bn-editor") === view.dom ? (block.dataset.id ?? null) : null;
    }

    function begin(view: EditorView, event: PointerEvent, target: Element) {
      if (event.button !== 0 || event.pointerType === "touch") return;
      if (event.metaKey || event.ctrlKey || event.altKey || !view.editable) return;
      const mode = view.dom.contains(target) ? "text" : "box";
      const anchor = mode === "text" ? textAnchor(view, event, target) : null;
      if (anchor === undefined) return;
      if (mode === "box" && !target.contains(view.dom)) return;
      const container = scrollContainerOf(view.dom);
      if (!container?.contains(target) || inScrollbar(container, event.clientX, event.clientY)) {
        return;
      }
      if (mode === "box" && event.clientY < view.dom.getBoundingClientRect().top - TOP_TOLERANCE) {
        return;
      }
      // A database outside the editor (below a wiki page's body, say) owns the
      // margin beside it.
      if (
        mode === "box" &&
        claimingTarget({ x: event.clientX, y: event.clientY }, target, view.dom)
      )
        return;
      const box = container.getBoundingClientRect();
      const point = { x: event.clientX, y: event.clientY };
      drag = {
        mode,
        anchor,
        pointerId: event.pointerId,
        container,
        origin: point,
        start: {
          x: point.x - box.left + container.scrollLeft,
          y: point.y - box.top + container.scrollTop,
        },
        pointer: point,
        active: false,
        inset: 0,
        measured: null,
        ids: [],
        additive: event.shiftKey,
        delegate: null,
      };
      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", onUp, true);
      window.addEventListener("pointercancel", cancel, true);
    }

    function onPointerDown(event: PointerEvent) {
      const view = liveView(editor);
      const target = event.target;
      if (!view || !(target instanceof Element)) return;
      if (blockSelectionIds(view.state).length && !keepsSelection(editor, view, target, event)) {
        clearBlockSelection(view, "end");
      }
      if (!drag) begin(view, event, target);
    }

    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      stop();
      window.clearTimeout(commitTimer);
      overlay.remove();
    };
  }, [editor]);

  return null;
}
