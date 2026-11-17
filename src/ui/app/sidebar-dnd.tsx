"use client";

import { cn } from "@/lib/cn";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useToast } from "../toast";
import { markLanded } from "./landed";
import {
  type MadeMove,
  type MoveResult,
  announceMoves,
  requestMove,
  sameParent,
  undoMoves,
} from "./move-undo";

export type DropZone = "before" | "after" | "inside";

export type MoveTarget = {
  parentType: "teamspace" | "page" | "database" | "workspace_private";
  parentId: string | null;
  index?: number;
};

type DragState = {
  draggingId: string | null;
  overId: string | null;
  zone: DropZone | null;
  /** A dropped page whose move is still on its way: its row stays dimmed until it lands. */
  settlingId: string | null;
};

type SidebarDndValue = DragState & {
  begin: (id: string) => void;
  end: () => void;
  hover: (id: string, zone: DropZone) => void;
  leave: (id: string) => void;
  drop: (target: MoveTarget) => Promise<boolean>;
  /** Where the last drag was dropped (null when it was cancelled). */
  lastDropTarget: () => Element | null;
};

const SidebarDndContext = createContext<SidebarDndValue>({
  draggingId: null,
  overId: null,
  zone: null,
  settlingId: null,
  begin: () => {},
  end: () => {},
  hover: () => {},
  leave: () => {},
  drop: async () => false,
  lastDropTarget: () => null,
});

export const useSidebarDnd = () => useContext(SidebarDndContext);

export function SidebarDndProvider({
  children,
  onMoved,
}: {
  children: React.ReactNode;
  onMoved: () => void | Promise<void>;
}) {
  const { toast } = useToast();
  const router = useRouter();
  const [state, setState] = useState<DragState>({
    draggingId: null,
    overId: null,
    zone: null,
    settlingId: null,
  });
  const draggingRef = useRef<string | null>(null);
  draggingRef.current = state.draggingId;
  const dropTarget = useRef<Element | null>(null);

  const begin = useCallback((id: string) => {
    dropTarget.current = null;
    setState((prev) => ({ ...prev, draggingId: id, overId: null, zone: null }));
  }, []);

  // Remember where a drop lands (before any row's own handler runs), so rows that opened while
  // the page was dragged over them can close again when it went somewhere else.
  const dragging = !!state.draggingId;
  useEffect(() => {
    if (!dragging) return;
    const onDrop = (event: DragEvent) => {
      dropTarget.current = event.target instanceof Element ? event.target : null;
    };
    document.addEventListener("drop", onDrop, true);
    return () => document.removeEventListener("drop", onDrop, true);
  }, [dragging]);

  const end = useCallback(() => {
    setState((prev) => ({ ...prev, draggingId: null, overId: null, zone: null }));
  }, []);

  const hover = useCallback((id: string, zone: DropZone) => {
    setState((prev) =>
      prev.overId === id && prev.zone === zone ? prev : { ...prev, overId: id, zone },
    );
  }, []);

  const leave = useCallback((id: string) => {
    setState((prev) => (prev.overId === id ? { ...prev, overId: null, zone: null } : prev));
  }, []);

  const drop = useCallback(
    async (target: MoveTarget) => {
      const pageId = draggingRef.current;
      setState({ draggingId: null, overId: null, zone: null, settlingId: pageId });
      if (!pageId) return false;
      const settled = () =>
        setState((prev) => (prev.settlingId === pageId ? { ...prev, settlingId: null } : prev));
      let result: MoveResult;
      try {
        result = await requestMove(pageId, target);
      } catch (error) {
        settled();
        // The server says why when it can ("not allowed to edit that teamspace", a page into
        // its own sub-page); otherwise the plain failure.
        toast(error instanceof Error && error.message ? error.message : "Couldn’t move the page", {
          tone: "error",
        });
        return false;
      }
      // Where it lands glows once: the row the refresh puts there, or (moved among its
      // siblings) the same row in its new place.
      markLanded(pageId, "moved");
      try {
        await onMoved();
      } catch {}
      settled();
      const to = { parentType: target.parentType, parentId: target.parentId };
      if (!result.from || sameParent(result.from, to))
        markLanded(pageId, "moved", { inPlace: true });
      // Reordering among siblings needs no word; a new parent gets the same toast as Move to.
      if (result.from && !sameParent(result.from, to)) {
        const made: MadeMove[] = [{ id: pageId, from: result.from, to }];
        announceMoves(made, () => router.refresh());
        const undo = async () => {
          try {
            await undoMoves(made);
          } catch (error) {
            toast(
              error instanceof Error && error.message
                ? error.message
                : "Couldn’t move the page back",
              { tone: "error" },
            );
          }
          try {
            await onMoved();
          } catch {}
          announceMoves(made, () => router.refresh());
        };
        toast(`Moved to ${result.to.title}`, {
          action: { label: "Undo", onClick: () => void undo() },
        });
      }
      return true;
    },
    [onMoved, router, toast],
  );

  const lastDropTarget = useCallback(() => dropTarget.current, []);

  const value = useMemo(
    () => ({ ...state, begin, end, hover, leave, drop, lastDropTarget }),
    [state, begin, end, hover, leave, drop, lastDropTarget],
  );

  return <SidebarDndContext.Provider value={value}>{children}</SidebarDndContext.Provider>;
}

/** How long a closed row waits under a dragged page before it opens. */
export const SPRING_OPEN_MS = 600;

/**
 * Lets a closed row open while a page is held over its middle, so you can drop deep into the
 * tree without letting go. Rows opened this way close again if the page lands somewhere else.
 * `wrapperRef` goes on the element holding the row and its children.
 */
export function useSpringOpen(open: () => void, close: () => void) {
  const { draggingId, lastDropTarget } = useSidebarDnd();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openedByDrag = useRef(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const actions = useRef({ open, close });
  actions.current = { open, close };

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  /** Call on every drag-over: `armed` when the page is over the middle of a closed row. */
  const arm = useCallback(
    (armed: boolean) => {
      if (!armed) return cancel();
      if (timer.current) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        openedByDrag.current = true;
        actions.current.open();
      }, SPRING_OPEN_MS);
    },
    [cancel],
  );

  useEffect(() => {
    if (draggingId) return;
    cancel();
    if (!openedByDrag.current) return;
    openedByDrag.current = false;
    const landed = lastDropTarget();
    if (!landed || !wrapperRef.current?.contains(landed)) actions.current.close();
  }, [draggingId, cancel, lastDropTarget]);

  useEffect(() => cancel, [cancel]);

  return { wrapperRef, arm, cancel };
}

/**
 * Whether a dragleave really left `element`, rather than moving between its children (which
 * fires dragleave too). Browsers that leave out relatedTarget are judged by the pointer.
 */
export function leftElement(event: React.DragEvent, element: HTMLElement | null): boolean {
  if (!element) return true;
  if (event.relatedTarget instanceof Node) return !element.contains(event.relatedTarget);
  const rect = element.getBoundingClientRect();
  return !(
    event.clientX > rect.left &&
    event.clientX < rect.right &&
    event.clientY > rect.top &&
    event.clientY < rect.bottom
  );
}

export function zoneFromEvent(
  event: React.DragEvent,
  element: HTMLElement,
  allowInside: boolean,
): DropZone {
  const rect = element.getBoundingClientRect();
  const offset = event.clientY - rect.top;
  if (!allowInside) return offset < rect.height / 2 ? "before" : "after";
  const edge = rect.height * 0.28;
  if (offset < edge) return "before";
  if (offset > rect.height - edge) return "after";
  return "inside";
}

export function DropIndicator({
  active,
  zone,
  indent = 0,
}: { active: boolean; zone: DropZone | null; indent?: number }) {
  if (!active || zone === "inside" || !zone) return null;
  return (
    <span
      className="easel-drop-line"
      style={{ [zone === "before" ? "top" : "bottom"]: -1, left: indent }}
      aria-hidden
    />
  );
}

export const insideClass = (active: boolean, zone: DropZone | null) =>
  cn(active && zone === "inside" && "bg-[var(--accent-bg)] ring-1 ring-inset ring-[var(--accent)]");
