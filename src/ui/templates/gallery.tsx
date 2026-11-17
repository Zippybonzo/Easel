"use client";

import { EASEL_BLOCK_SCHEMA, normaliseBlocks } from "@/lib/block-schema";
import { cn } from "@/lib/cn";
import { apiGet, apiPost } from "@/lib/fetcher";
import type { MenuInput } from "@/lib/menu-entries";
import {
  BUILT_IN_TEMPLATES,
  type BuiltInTemplate,
  TEMPLATE_CATEGORIES,
  previewBlocks,
} from "@/templates";
import {
  DATABASE_TEMPLATES,
  DATABASE_TEMPLATE_CATEGORIES,
  type DatabaseTemplate,
  defaultFeatures,
  templateMatches,
} from "@/templates/databases";
import { ArrowLeft, ExternalLink, Eye, FilePlus, Link2, Search, X } from "@/ui/icons";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLinkActions } from "../app/page-actions";
import { useWorkspace } from "../app/providers";
import { Button, iconButtonClass } from "../button";
import { EmptyState } from "../empty-state";
import { Icon } from "../icon";
import { PageIcon, type PageIconValue } from "../page-icon";
import { Skeleton } from "../skeleton";
import { useToast } from "../toast";
import { Tooltip } from "../tooltip";
import { TemplateCustomizer } from "./customize-lazy";
import { DescribeBanner, DescribeDatabase } from "./describe-lazy";
import { DatabaseThumbnail, PageThumbnail, TemplateCard } from "./thumbnail";

const ReadOnlyEditor = dynamic(() => import("@/editor/editor").then((m) => m.ReadOnlyEditor), {
  ssr: false,
  loading: () => <Skeleton className="h-32 w-full" />,
});

export type TemplateTarget =
  /** `open` starts on one template's preview, such as the one the page's title asks for. */
  | { pageId: string; open?: string }
  | { parentType: "teamspace" | "page" | "workspace_private"; parentId: string | null };

type WorkspaceTemplate = { id: string; title: string; icon: PageIconValue };

type Item =
  | { key: string; kind: "page"; category: string; template: BuiltInTemplate }
  | { key: string; kind: "database"; category: string; template: DatabaseTemplate }
  | { key: string; kind: "workspace"; category: string; template: WorkspaceTemplate };

const SUGGESTED = "suggested";
const WORKSPACE = "workspace";

const SUGGESTED_KEYS = [
  "database:tasks",
  "database:projects",
  "database:docs",
  "page:meeting-notes",
  "database:classes",
  "page:weekly-plan",
  "database:crm",
  "database:habit-tracker",
  "page:design-spec",
];

const CATEGORY_ICONS: Record<string, string> = {
  [SUGGESTED]: "ThumbsUp",
  projects: "SquareKanban",
  docs: "BookOpen",
  meetings: "CalendarDays",
  engineering: "Code",
  design: "Palette",
  marketing: "Megaphone",
  people: "Users",
  school: "GraduationCap",
  personal: "Heart",
  finance: "Wallet",
  [WORKSPACE]: "Building2",
};

function galleryCategories(): { id: string; label: string }[] {
  const list: { id: string; label: string }[] = DATABASE_TEMPLATE_CATEGORIES.map((c) => ({
    id: c.id,
    label: c.label,
  }));
  for (const c of TEMPLATE_CATEGORIES)
    if (!list.some((existing) => existing.id === c.id)) {
      const after = list.findIndex((existing) => existing.id === "engineering");
      list.splice(after >= 0 ? after + 1 : list.length, 0, { id: c.id, label: c.label });
    }
  return list;
}

function useWorkspaceTemplates(enabled: boolean) {
  const [items, setItems] = useState<WorkspaceTemplate[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    apiGet<{ templates: WorkspaceTemplate[] }>("/api/templates/workspace")
      .then((r) => !cancelled && setItems(r.templates))
      .catch(() => !cancelled && setItems([]));
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return items;
}

function BuiltInPreview({ template }: { template: BuiltInTemplate }) {
  const content = useMemo(
    () => normaliseBlocks(previewBlocks(template), EASEL_BLOCK_SCHEMA),
    [template],
  );
  return (
    <div className="px-6 pt-8 sm:px-[54px]">
      <div className="mb-4 text-[30px] leading-[1.2] font-bold tracking-[-0.01em] [text-wrap:balance] sm:text-[36px]">
        <span className="mr-2 text-[var(--emoji-ink)]">{template.emoji}</span>
        {template.title}
      </div>
      <ReadOnlyEditor key={template.id} content={content} />
    </div>
  );
}

function WorkspacePreview({ template }: { template: WorkspaceTemplate }) {
  const [blocks, setBlocks] = useState<any[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    setBlocks(null);
    apiGet<{ blocks: any[] }>(`/api/pages/${template.id}/document`)
      .then((r) => !cancelled && setBlocks(r.blocks))
      .catch(() => !cancelled && setBlocks([]));
    return () => {
      cancelled = true;
    };
  }, [template.id]);
  return (
    <div className="px-6 pt-8 sm:px-[54px]">
      <div className="mb-4 flex items-center gap-2 text-[30px] leading-[1.2] font-bold tracking-[-0.01em] sm:text-[36px]">
        <PageIcon icon={template.icon} size={34} />
        {template.title || "Untitled"}
      </div>
      {blocks ? (
        <ReadOnlyEditor key={template.id} content={blocks} />
      ) : (
        <Skeleton className="h-32 w-full" />
      )}
    </div>
  );
}

function WorkspaceThumbnail({ template }: { template: WorkspaceTemplate }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-w-0 items-center gap-1.5 text-[14px] font-semibold">
        <PageIcon icon={template.icon} size={14} />
        <span className="truncate">{template.title || "Untitled"}</span>
      </div>
      {[82, 64, 74, 48, 58].map((width, i) => (
        <span
          key={i}
          className="block h-[7px] rounded-full bg-[var(--bg-active)]"
          style={{ width: `${width}%` }}
        />
      ))}
    </div>
  );
}

function ItemCard({ item, onOpen, onUse }: { item: Item; onOpen: () => void; onUse: () => void }) {
  const links = useLinkActions();
  const menu: MenuInput[] = [
    {
      type: "item",
      label: item.kind === "database" ? "Customize" : "Preview",
      icon: <Eye size={15} />,
      onSelect: onOpen,
    },
    { type: "item", label: "Use template", icon: <FilePlus size={15} />, onSelect: onUse },
    item.kind === "workspace" && { type: "separator" },
    item.kind === "workspace" && {
      type: "item",
      label: "Open original page",
      icon: <ExternalLink size={15} />,
      onSelect: () => links.openInNewTab(`/${item.template.id}`),
    },
    item.kind === "workspace" && {
      type: "item",
      label: "Copy link",
      icon: <Link2 size={15} />,
      onSelect: () => void links.copyLink(`/${item.template.id}`),
    },
  ];
  if (item.kind === "database")
    return (
      <TemplateCard
        menu={menu}
        title={item.template.name}
        emoji={item.template.emoji}
        description={item.template.description}
        tint={item.template.tint}
        badge="Database"
        onPick={onOpen}
      >
        <DatabaseThumbnail template={item.template} />
      </TemplateCard>
    );
  if (item.kind === "page")
    return (
      <TemplateCard
        menu={menu}
        title={item.template.name}
        emoji={item.template.emoji}
        description={item.template.description}
        badge="Page"
        onPick={onOpen}
      >
        <PageThumbnail template={item.template} />
      </TemplateCard>
    );
  return (
    <TemplateCard
      menu={menu}
      title={item.template.title || "Untitled"}
      emoji={<PageIcon icon={item.template.icon} size={15} />}
      description="Copies this page, including its sub-pages and databases."
      onPick={onOpen}
    >
      <WorkspaceThumbnail template={item.template} />
    </TemplateCard>
  );
}

function PageDetail({
  item,
  busy,
  onBack,
  onUse,
}: {
  item: Extract<Item, { kind: "page" | "workspace" }>;
  busy: boolean;
  onBack: () => void;
  onUse: () => void;
}) {
  const name = item.kind === "page" ? item.template.name : item.template.title || "Untitled";
  const description =
    item.kind === "page"
      ? item.template.description
      : "Copies this page, including its sub-pages and databases.";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DialogPrimitive.Title className="sr-only">{name}</DialogPrimitive.Title>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border)] py-3 pl-3 pr-12 sm:pl-4">
        <Tooltip label="Back to templates">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to templates"
            className={cn(iconButtonClass, "text-[var(--text-secondary)]")}
          >
            <ArrowLeft size={16} />
          </button>
        </Tooltip>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-semibold leading-[20px]">{name}</div>
          <div className="truncate text-[13px] leading-[18px] text-[var(--text-secondary)]">
            {description}
          </div>
        </div>
        <Button variant="primary" loading={busy} onClick={onUse}>
          {busy ? "Adding…" : "Use template"}
        </Button>
      </div>
      <div className="easel-scroll min-h-0 flex-1 overflow-y-auto pb-10">
        <div className="mx-auto w-full max-w-[900px]">
          {item.kind === "page" ? (
            <BuiltInPreview template={item.template} />
          ) : (
            <WorkspacePreview template={item.template} />
          )}
        </div>
      </div>
    </div>
  );
}

export function TemplateGallery({
  target,
  onDone,
  className,
  hideTitle = false,
}: {
  target: TemplateTarget;
  onDone?: () => void;
  className?: string;
  /** Drop the "Templates" heading when the screen around the gallery already carries it. */
  hideTitle?: boolean;
}) {
  const { user } = useWorkspace();
  const { toast } = useToast();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>(SUGGESTED);
  const [openKey, setOpenKey] = useState<string | null>(("open" in target && target.open) || null);
  const [busy, setBusy] = useState(false);
  const [describing, setDescribing] = useState(false);
  const member = user.role !== "guest";
  const workspaceTemplates = useWorkspaceTemplates(member);

  const items = useMemo<Item[]>(
    () => [
      ...DATABASE_TEMPLATES.map(
        (t): Item => ({
          key: `database:${t.id}`,
          kind: "database",
          category: t.category,
          template: t,
        }),
      ),
      ...BUILT_IN_TEMPLATES.map(
        (t): Item => ({ key: `page:${t.id}`, kind: "page", category: t.category, template: t }),
      ),
      ...(workspaceTemplates ?? []).map(
        (t): Item => ({
          key: `workspace:${t.id}`,
          kind: "workspace",
          category: WORKSPACE,
          template: t,
        }),
      ),
    ],
    [workspaceTemplates],
  );

  const categories = useMemo(
    () => [
      { id: SUGGESTED, label: "Suggested" },
      ...galleryCategories().filter((c) => items.some((i) => i.category === c.id)),
      ...(member ? [{ id: WORKSPACE, label: "Workspace templates" }] : []),
    ],
    [items, member],
  );

  const needle = query.trim().toLowerCase();
  const matches = (item: Item) => {
    if (item.kind === "database") return templateMatches(item.template, needle);
    const t = item.template;
    const text =
      item.kind === "page"
        ? `${item.template.name} ${item.template.description} ${item.template.title}`
        : (t as WorkspaceTemplate).title;
    return needle.split(/\s+/).every((word) => text.toLowerCase().includes(word));
  };
  const shown = needle
    ? items.filter(matches)
    : category === SUGGESTED
      ? SUGGESTED_KEYS.map((key) => items.find((i) => i.key === key)).filter((i): i is Item => !!i)
      : items.filter((i) => i.category === category);
  const heading = needle
    ? `${shown.length} ${shown.length === 1 ? "result" : "results"}`
    : (categories.find((c) => c.id === category)?.label ?? "");

  const open = openKey ? items.find((i) => i.key === openKey) : undefined;
  // Coming back from a preview, customizer or draft fades the grid in; the first open does not.
  const wasDetail = useRef(false);
  const returning = wasDetail.current && !open && !describing;
  if (open || describing) wasDetail.current = true;
  else if (returning) wasDetail.current = false;

  const finish = async (pageId: string) => {
    window.dispatchEvent(new Event("easel:sidebar-refresh"));
    onDone?.();
    // The open editor receives the new body live from the page's Durable Object; a refresh brings
    // the title, icon and cover that came with the template, without reloading the whole app.
    if ("pageId" in target) router.refresh();
    else router.push(`/${pageId}`);
  };

  const applyPage = async (item: Extract<Item, { kind: "page" | "workspace" }>) => {
    if (busy) return;
    setBusy(true);
    try {
      const body =
        item.kind === "page"
          ? { templateId: item.template.id }
          : { sourcePageId: item.template.id };
      const pageId =
        "pageId" in target
          ? target.pageId
          : (await apiPost<{ id: string }>("/api/pages", target)).id;
      await apiPost(`/api/pages/${pageId}/apply-template`, body);
      await finish(pageId);
    } catch (e) {
      toast((e as Error).message || "Could not use this template", { tone: "error" });
      setBusy(false);
    }
  };

  const createDatabase = async (template: DatabaseTemplate, features: string[]) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiPost<{ pageId: string }>("/api/databases/from-template", {
        target,
        templateId: template.id,
        features,
      });
      await finish(res.pageId);
    } catch (e) {
      toast((e as Error).message || "Could not create the database", { tone: "error" });
      setBusy(false);
    }
  };

  /** Builds a drafted database with the same builder the templates use. */
  const createDrafted = async (template: DatabaseTemplate) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiPost<{ pageId: string }>("/api/ai/database-draft/create", {
        target,
        template,
      });
      await finish(res.pageId);
    } catch (e) {
      toast((e as Error).message || "Could not create the database", { tone: "error" });
      setBusy(false);
    }
  };

  if (describing)
    return (
      <div className={cn("easel-page-enter flex min-h-0 flex-col", className)}>
        <DialogPrimitive.Title className="sr-only">Describe your database</DialogPrimitive.Title>
        <DescribeDatabase
          busy={busy}
          onBack={() => setDescribing(false)}
          onCreate={(template) => void createDrafted(template)}
        />
      </div>
    );

  if (open?.kind === "database")
    return (
      <div className={cn("easel-page-enter flex min-h-0 flex-col", className)}>
        <DialogPrimitive.Title className="sr-only">
          Customize {open.template.name}
        </DialogPrimitive.Title>
        <TemplateCustomizer
          template={open.template}
          busy={busy}
          onBack={() => setOpenKey(null)}
          onContinue={(features) => void createDatabase(open.template, features)}
        />
      </div>
    );

  if (open)
    return (
      <div className={cn("easel-page-enter flex min-h-0 flex-col", className)}>
        <PageDetail
          item={open}
          busy={busy}
          onBack={() => setOpenKey(null)}
          onUse={() => void applyPage(open)}
        />
      </div>
    );

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div
        className={cn(
          "flex shrink-0 items-center gap-3 border-b border-[var(--border)] py-3",
          // The dialog's close button sits over the right end of this bar.
          hideTitle ? "px-2" : "pl-4 pr-12 sm:pl-5",
        )}
      >
        <DialogPrimitive.Title
          className={hideTitle ? "sr-only" : "shrink-0 text-[16px] font-semibold"}
        >
          Templates
        </DialogPrimitive.Title>
        <div className={cn("relative w-full max-w-[420px]", !hideTitle && "mx-auto")}>
          <Search
            size={14}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
            aria-hidden
          />
          <input
            // In the dialog you came to search; on the Templates page (and on a phone) focusing it
            // would ring the box or raise the keyboard before you have looked.
            autoFocus={!hideTitle}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search templates"
            aria-label="Search templates"
            className="h-8 w-full rounded-[6px] bg-[var(--bg-input)] pl-8 pr-8 text-[14px] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border)] outline-none transition-shadow placeholder:text-[var(--text-tertiary)] focus:shadow-[var(--shadow-focus)]"
          />
          {query ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery("")}
              className="easel-hover absolute right-0.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
            >
              <X size={14} />
            </button>
          ) : null}
        </div>
      </div>
      <div
        className={cn("flex min-h-0 flex-1 flex-col md:flex-row", returning && "easel-page-enter")}
      >
        <nav
          aria-label="Template categories"
          className="easel-scroll flex shrink-0 gap-0.5 overflow-x-auto border-b border-[var(--border)] p-2 md:w-[212px] md:flex-col md:overflow-y-auto md:border-b-0 md:border-r"
        >
          {categories.map((c) => {
            const active = !needle && category === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setCategory(c.id);
                  setQuery("");
                }}
                aria-current={active ? "true" : undefined}
                className={cn(
                  "easel-hover flex h-9 shrink-0 items-center gap-2 rounded-[6px] px-2.5 text-left md:h-[30px] md:px-2 text-[14px] whitespace-nowrap active:bg-[var(--bg-active)]",
                  active
                    ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
                )}
              >
                <Icon
                  name={CATEGORY_ICONS[c.id] ?? "LayoutTemplate"}
                  glyph="line"
                  size={15}
                  className={cn(
                    "shrink-0",
                    active ? "text-[var(--text-primary)]" : "text-[var(--text-tertiary)]",
                  )}
                />
                {c.label}
              </button>
            );
          })}
        </nav>
        <div className="easel-scroll min-h-0 flex-1 overflow-y-auto">
          <div className="@container px-4 pb-10 pt-4 sm:px-6 sm:pt-5">
            {!needle && category === SUGGESTED ? (
              <DescribeBanner className="mb-4" onPick={() => setDescribing(true)} />
            ) : null}
            {/* Switching category remounts this block so the new list fades in (search keeps one). */}
            <div key={needle ? "search" : category} className="easel-page-enter">
              <h2
                className="mb-3 text-[14px] font-semibold tabular-nums text-[var(--text-secondary)]"
                aria-live="polite"
              >
                {heading}
              </h2>
              {category === WORKSPACE && !needle && workspaceTemplates === null ? (
                <div className="grid gap-4 @lg:grid-cols-2 @3xl:grid-cols-3">
                  <Skeleton className="h-[222px]" radius={8} />
                  <Skeleton className="h-[222px]" radius={8} />
                </div>
              ) : shown.length ? (
                <div className="grid gap-4 @lg:grid-cols-2 @3xl:grid-cols-3">
                  {shown.map((item) => (
                    <ItemCard
                      key={item.key}
                      item={item}
                      onOpen={() => setOpenKey(item.key)}
                      onUse={() =>
                        void (item.kind === "database"
                          ? createDatabase(item.template, defaultFeatures(item.template))
                          : applyPage(item))
                      }
                    />
                  ))}
                </div>
              ) : (
                <EmptyState
                  compact
                  icon={<Search size={16} />}
                  title={
                    needle
                      ? `No templates match “${query.trim()}”`
                      : category === WORKSPACE
                        ? "No workspace templates yet"
                        : "No templates in this category yet"
                  }
                  description={
                    needle
                      ? "Try a different word, or pick a category."
                      : category === WORKSPACE
                        ? "Open a page’s menu and choose Use as template."
                        : undefined
                  }
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
