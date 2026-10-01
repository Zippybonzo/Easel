"use client";

import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { useToast } from "../toast";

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
};

type SidebarDndValue = DragState & {
  begin: (id: string) => void;
  end: () => void;
  hover: (id: string, zone: DropZone) => void;
  leave: (id: string) => void;
  drop: (target: MoveTarget) => Promise<boolean>;
};

const SidebarDndContext = createContext<SidebarDndValue>({
  draggingId: null,
  overId: null,
  zone: null,
  begin: () => {},
  end: () => {},
  hover: () => {},
  leave: () => {},
  drop: async () => false,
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
  const [state, setState] = useState<DragState>({
    draggingId: null,
    overId: null,
    zone: null,
  });
  const draggingRef = useRef<string | null>(null);
  draggingRef.current = state.draggingId;

  const begin = useCallback((id: string) => {
    setState({ draggingId: id, overId: null, zone: null });
  }, []);

  const end = useCallback(() => {
    setState({ draggingId: null, overId: null, zone: null });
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
      setState({ draggingId: null, overId: null, zone: null });
      if (!pageId) return false;
      try {
        await apiPost(`/api/pages/${pageId}/move`, target);
      } catch {
        toast("Couldn't move the page", { tone: "error" });
        return false;
      }
      try {
        await onMoved();
      } catch {}
      return true;
    },
    [onMoved, toast],
  );

  const value = useMemo(
    () => ({ ...state, begin, end, hover, leave, drop }),
    [state, begin, end, hover, leave, drop],
  );

  return <SidebarDndContext.Provider value={value}>{children}</SidebarDndContext.Provider>;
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
