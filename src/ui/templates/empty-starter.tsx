"use client";

import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import type { DatabaseLayout } from "@/templates/databases";
import {
  CalendarDays,
  ClipboardList,
  Columns3,
  FileUp,
  GanttChart,
  LayoutGrid,
  LayoutTemplate,
  List,
  Loader2,
  MoreHorizontal,
  Table2,
} from "@/ui/icons";
import { useLayoutEffect, useRef, useState } from "react";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "../menu";
import { useToast } from "../toast";
import { Tooltip } from "../tooltip";
import { openDatabaseTemplates } from "./database-picker";
import { OPEN_TEMPLATES_EVENT } from "./host";

const LAYOUTS: { layout: DatabaseLayout; label: string; icon: React.ReactNode }[] = [
  { layout: "table", label: "Table", icon: <Table2 size={15} /> },
  { layout: "board", label: "Board", icon: <Columns3 size={15} /> },
  { layout: "list", label: "List", icon: <List size={15} /> },
  { layout: "calendar", label: "Calendar", icon: <CalendarDays size={15} /> },
  { layout: "timeline", label: "Timeline", icon: <GanttChart size={15} /> },
  { layout: "gallery", label: "Gallery", icon: <LayoutGrid size={15} /> },
];

const chipClass =
  "easel-hover easel-press flex h-9 shrink-0 items-center gap-2 rounded-full bg-[var(--bg-hover)] px-3.5 text-[14px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-active)] disabled:pointer-events-none disabled:opacity-60 data-[state=open]:bg-[var(--bg-active)]";

function useDock(anchor: React.RefObject<HTMLDivElement | null>) {
  const [box, setBox] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const node = anchor.current;
    if (!node) return;
    const measure = () => {
      const rect = node.getBoundingClientRect();
      setBox((prev) =>
        prev && prev.left === rect.left && prev.width === rect.width
          ? prev
          : { left: rect.left, width: rect.width },
      );
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    let el: HTMLElement | null = node;
    for (let depth = 0; el && depth < 6; depth++) {
      observer?.observe(el);
      el = el.parentElement;
    }
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [anchor]);
  return box;
}

export function EmptyPageStarter({ pageId }: { pageId: string }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const anchor = useRef<HTMLDivElement | null>(null);
  const box = useDock(anchor);

  const convert = async (layout: DatabaseLayout) => {
    if (busy) return;
    setBusy(layout);
    try {
      await apiPost("/api/databases/from-template", { target: { pageId }, layout });
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
      window.location.reload();
    } catch (e) {
      toast((e as Error).message || "Could not create the database", { tone: "error" });
      setBusy(null);
    }
  };

  return (
    <div ref={anchor} data-testid="empty-page-starter" className="h-0">
      <div
        className={cn(
          "fixed bottom-[calc(28px+var(--safe-bottom,0px))] z-20 flex flex-col gap-2 transition-opacity",
          box ? "opacity-100" : "opacity-0",
        )}
        style={box ? { left: box.left, width: box.width } : undefined}
      >
        <p className="px-1 text-[12px] font-medium text-[var(--text-tertiary)]">Get started with</p>
        <div className="easel-scroll easel-touch-scroll -mx-1 flex items-center gap-2 overflow-x-auto px-1 pb-1">
          <button
            type="button"
            className={chipClass}
            onClick={() => openDatabaseTemplates({ pageId })}
          >
            <Table2 size={16} className="text-[var(--text-secondary)]" aria-hidden />
            Database
          </button>
          <button
            type="button"
            className={chipClass}
            disabled={!!busy}
            onClick={() => void convert("form")}
          >
            {busy === "form" ? (
              <Loader2 size={16} className="easel-spin" aria-hidden />
            ) : (
              <ClipboardList size={16} className="text-[var(--text-secondary)]" aria-hidden />
            )}
            Form
          </button>
          <button
            type="button"
            className={chipClass}
            onClick={() =>
              window.dispatchEvent(new CustomEvent(OPEN_TEMPLATES_EVENT, { detail: { pageId } }))
            }
          >
            <LayoutTemplate size={16} className="text-[var(--text-secondary)]" aria-hidden />
            Templates
          </button>
          <Menu>
            <Tooltip label="More ways to start" side="top">
              <MenuTrigger asChild>
                <button
                  type="button"
                  aria-label="More ways to start"
                  className={cn(chipClass, "w-9 justify-center px-0")}
                >
                  {busy && busy !== "form" ? (
                    <Loader2 size={16} className="easel-spin" />
                  ) : (
                    <MoreHorizontal size={16} />
                  )}
                </button>
              </MenuTrigger>
            </Tooltip>
            <MenuContent align="start" side="top" className="w-[220px]">
              <MenuLabel>Turn into a database</MenuLabel>
              {LAYOUTS.map((item) => (
                <MenuItem
                  key={item.layout}
                  icon={item.icon}
                  disabled={!!busy}
                  onSelect={() => void convert(item.layout)}
                >
                  {item.label}
                </MenuItem>
              ))}
              <MenuSeparator />
              <MenuItem
                icon={<FileUp size={15} />}
                onSelect={() =>
                  window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: "import" }))
                }
              >
                Import
              </MenuItem>
            </MenuContent>
          </Menu>
        </div>
      </div>
    </div>
  );
}
