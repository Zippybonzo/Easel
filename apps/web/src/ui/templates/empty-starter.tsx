"use client";

import { useAi } from "@/ai/context";
import { openAgent } from "@/ai/open";
import { cn } from "@/lib/cn";
import { apiGet, apiPost } from "@/lib/fetcher";
import type { DatabaseLayout } from "@/templates/databases";
import { type TemplateSuggestion, suggestTemplate } from "@/templates/suggest";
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
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AiMark } from "../ai/mark";
import { useWorkspace } from "../app/providers";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "../menu";
import { PageIcon, type PageIconValue } from "../page-icon";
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

type OwnTemplate = { id: string; title: string; icon: unknown };

let ownTemplates: { at: number; list: Promise<OwnTemplate[]> } | null = null;

/** The workspace's own templates, asked for at most once a minute, not on every empty page. */
function loadOwnTemplates(): Promise<OwnTemplate[]> {
  if (!ownTemplates || Date.now() - ownTemplates.at > 60_000)
    ownTemplates = {
      at: Date.now(),
      list: apiGet<{ templates: OwnTemplate[] }>("/api/templates/workspace")
        .then((r) => r.templates)
        .catch(() => {
          ownTemplates = null;
          return [];
        }),
    };
  return ownTemplates.list;
}

/** The page's title as it is typed, from the title field's own announcements. */
function useLiveTitle(pageId: string, initial: string) {
  const [title, setTitle] = useState(initial);
  useEffect(() => setTitle(initial), [pageId, initial]);
  useEffect(() => {
    const onTitle = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: unknown; title?: unknown } | null>).detail;
      if (detail?.id === pageId && typeof detail.title === "string") setTitle(detail.title);
    };
    window.addEventListener("easel:page-title", onTitle);
    return () => window.removeEventListener("easel:page-title", onTitle);
  }, [pageId]);
  return title;
}

/** The template the title asks for ("Weekly team meeting" → Meeting notes), if any. */
function useTitleTemplate(pageId: string, initialTitle: string): TemplateSuggestion | null {
  const { user } = useWorkspace();
  const member = user.role !== "guest";
  const title = useLiveTitle(pageId, initialTitle);
  const [own, setOwn] = useState<OwnTemplate[]>([]);
  useEffect(() => {
    if (!member) return;
    let cancelled = false;
    void loadOwnTemplates().then((list) => {
      if (!cancelled) setOwn(list.filter((t) => t.id !== pageId));
    });
    return () => {
      cancelled = true;
    };
  }, [member, pageId]);
  return useMemo(() => suggestTemplate(title, own), [title, own]);
}

export function EmptyPageStarter({ pageId, title = "" }: { pageId: string; title?: string }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const anchor = useRef<HTMLDivElement | null>(null);
  const box = useDock(anchor);
  const suggestion = useTitleTemplate(pageId, title);
  const liveTitle = useLiveTitle(pageId, title).trim();
  const ai = useAi();

  // The page's AI bar rests in the same corner; it stays out of the row's way (see ai.css).
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-empty-starter", "");
    return () => root.removeAttribute("data-empty-starter");
  }, []);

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
          // On a phone the row stops short of the Easel Agent button in the corner.
          "easel-arrive fixed bottom-[calc(28px+var(--safe-bottom,0px))] z-20 flex flex-col gap-2 transition-opacity max-sm:pr-12",
          box ? "opacity-100" : "opacity-0",
        )}
        style={box ? { left: box.left, width: box.width } : undefined}
      >
        <p className="px-1 text-[12px] font-medium text-[var(--text-secondary)]">
          Get started with
        </p>
        {/* One row that scrolls sideways on a phone; wrapping pushed the last chip off screen. */}
        <div className="easel-scroll easel-touch-scroll -mx-1 flex items-center gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible">
          {ai.can("agent") ? (
            <button
              type="button"
              className={cn(chipClass, "ai-start-chip")}
              onClick={() =>
                openAgent({
                  pageId,
                  prompt: liveTitle
                    ? `Draft this page, “${liveTitle}”, for me. `
                    : "Draft this page for me. It’s about ",
                })
              }
            >
              <AiMark size={16} />
              Draft with Easel Agent
            </button>
          ) : null}
          {suggestion ? (
            <button
              type="button"
              className={chipClass}
              aria-label={`${suggestion.name} template`}
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent(OPEN_TEMPLATES_EVENT, {
                    detail: { pageId, open: `${suggestion.kind}:${suggestion.id}` },
                  }),
                )
              }
            >
              {suggestion.kind === "page" ? (
                <span className="text-[16px] leading-none text-[var(--emoji-ink)]" aria-hidden>
                  {suggestion.emoji}
                </span>
              ) : (
                <PageIcon icon={suggestion.icon as PageIconValue} size={16} />
              )}
              <span className="max-w-[200px] truncate">{suggestion.name || "Untitled"}</span>
            </button>
          ) : null}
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
