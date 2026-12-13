"use client";

import { cn } from "@/lib/cn";
import { AiMark } from "@/ui/ai";
import { type ReactNode, type RefObject, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";

/**
 * The shell of the AI bar, shared by a page's bar (./dock) and a database's: where it sits (centred
 * under the column it is about, following it as sidebars and panels open and close) and how it
 * looks closed (a wide capsule) and open (whatever the caller puts inside).
 *
 * On a page it floats over the viewport. Inside a centred row dialog or a side peek it is placed
 * in that surface instead: a dialog traps focus and makes everything outside it inert, so a bar
 * portalled to the body could be seen but not used.
 */

export type DockPlace = {
  /** Centre of the column, in the host's own coordinates (the viewport for the body). */
  left: number;
  width: number;
  /** A dialog or peek holding the column; null when it is the page itself. */
  host: HTMLElement | null;
};

/** The dialog or peek a column sits in, if any. */
function hostOf(el: HTMLElement): HTMLElement | null {
  return el.closest<HTMLElement>("[role='dialog'], .easel-peek");
}

export function useDockPlace(find: () => HTMLElement | null): DockPlace | null {
  const [place, setPlace] = useState<DockPlace | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `find` is read, not reacted to
  useLayoutEffect(() => {
    let frame = 0;
    let observer: ResizeObserver | null = null;
    let column: HTMLElement | null = null;
    const measure = () => {
      if (!column?.isConnected) return;
      const rect = column.getBoundingClientRect();
      if (!rect.width) return;
      const host = hostOf(column);
      const origin = host?.getBoundingClientRect();
      const next = {
        left: Math.round(rect.left + rect.width / 2 - (origin?.left ?? 0)),
        width: Math.round(rect.width),
        host,
      };
      setPlace((prev) =>
        prev && prev.left === next.left && prev.width === next.width && prev.host === next.host
          ? prev
          : next,
      );
    };
    const attach = () => {
      column = find();
      if (!column) {
        frame = requestAnimationFrame(attach);
        return;
      }
      measure();
      observer = new ResizeObserver(measure);
      // The column moves when anything around it resizes (a sidebar, the agent panel), not
      // only when it does, so its ancestors are watched too.
      for (
        let node: HTMLElement | null = column;
        node && node !== document.body;
        node = node.parentElement
      )
        observer.observe(node);
    };
    attach();
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  return place;
}

export function DockFrame({
  place,
  open,
  hidden,
  rootRef,
  idle,
  onExpand,
  children,
}: {
  place: DockPlace;
  open: boolean;
  hidden: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
  /** The closed bar's hint, and its accessible name. */
  idle: string;
  onExpand: () => void;
  /** The open panel's contents. */
  children: ReactNode;
}) {
  // The starters may run a little wider than the prompt (capped in CSS) before they scroll.
  const width = Math.max(280, Math.min(720, place.width - 32));
  const closedWidth = Math.max(240, Math.min(400, place.width - 32));
  return createPortal(
    <div
      ref={rootRef}
      className="ai-dock"
      data-state={open ? "open" : "closed"}
      data-hosted={place.host ? "" : undefined}
      data-hidden={hidden || undefined}
      aria-hidden={hidden || undefined}
      style={{ left: place.left, width: open ? width : closedWidth }}
    >
      {open ? (
        <div
          className="ai-dock-panel"
          role="dialog"
          aria-label="Ask AI"
          onMouseDown={(event) => {
            // Presses on the chips keep focus in the prompt.
            if (!(event.target as Element).closest("textarea")) event.preventDefault();
          }}
        >
          {children}
        </div>
      ) : (
        <button
          type="button"
          className={cn("ai-dock-pill easel-press")}
          aria-label={idle}
          tabIndex={hidden ? -1 : undefined}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onExpand}
        >
          <AiMark size={16} />
          <span className="ai-dock-pill-label">{idle}</span>
        </button>
      )}
    </div>,
    place.host ?? document.body,
  );
}
