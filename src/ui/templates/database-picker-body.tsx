"use client";

import type { DatabaseDTO } from "@/database/types";
import { propertyIcons } from "@/database/ui/layout-meta";
import { cn } from "@/lib/cn";
import { bgColorVar } from "@/lib/colors";
import { apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import type { MenuInput } from "@/lib/menu-entries";
import {
  DATABASE_TEMPLATES,
  DATABASE_TEMPLATE_CATEGORIES,
  type DatabaseLayout,
  type DatabaseTemplate,
  defaultFeatures,
  templateMatches,
} from "@/templates/databases";
import {
  ArrowUpRight,
  ChevronDown,
  ExternalLink,
  Eye,
  FilePlus,
  Link2,
  Loader2,
  Lock,
  Search,
  Table2,
  Users,
  X,
} from "@/ui/icons";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useLinkActions } from "../app/page-actions";
import { useWorkspace } from "../app/providers";
import { Button } from "../button";
import { EmptyState } from "../empty-state";
import { Icon } from "../icon";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../menu";
import { EntriesContextMenu } from "../menu-entries";
import { PageIcon } from "../page-icon";
import { Skeleton } from "../skeleton";
import { useToast } from "../toast";
import { TemplateCustomizer } from "./customize-lazy";
import type { DatabaseTemplateTarget } from "./database-picker";
import { DescribeBanner, DescribeDatabase } from "./describe-lazy";
import { DatabaseThumbnail, TemplateCard } from "./thumbnail";

type ExistingSource = { id: string; title: string; icon: any };
type Teamspace = { id: string; name: string; icon: string | null };
type Choice =
  | { templateId: string; features?: string[] }
  | { layout: DatabaseLayout }
  | { linkSourceId: string }
  /** A database drafted from a description, built by the same code as a template. */
  | { draft: DatabaseTemplate };

const EXISTING_PREVIEW = 4;

/**
 * The blank table "New database" made, which a template now takes the place of. Only while it is
 * untouched (no rows, the title still "Untitled"), and only to Trash: anything typed into it in
 * the meantime is kept where it is.
 */
async function retireBlank(databaseId: string): Promise<void> {
  try {
    const [page, rows] = await Promise.all([
      apiGet<{ page: { title: string; kind: string } }>(`/api/pages/${databaseId}`),
      apiPost<{ rows?: unknown[]; groups?: unknown[] }>(`/api/databases/${databaseId}/query`, {
        limit: 1,
      }),
    ]);
    const untitled = !page.page.title.trim() || page.page.title.trim() === "Untitled";
    if (page.page.kind !== "database" || !untitled || (rows.rows?.length ?? 0) > 0) return;
    await apiDelete(`/api/pages/${databaseId}`);
  } catch {}
}

function useExistingSources() {
  const [items, setItems] = useState<ExistingSource[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    const parse = (raw: string | null) => {
      try {
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    };
    Promise.all([
      apiGet<{ id: string; title: string; icon_json: string | null; kind?: string }[]>(
        "/api/pages/recent",
      ).catch(() => []),
      apiGet<{ databases: { id: string; title: string }[] }>("/api/databases").catch(() => ({
        databases: [],
      })),
    ]).then(([recent, all]) => {
      if (cancelled) return;
      const seen = new Set<string>();
      const out: ExistingSource[] = [];
      for (const r of recent)
        if (r.kind === "database" && !seen.has(r.id)) {
          seen.add(r.id);
          out.push({ id: r.id, title: r.title, icon: parse(r.icon_json) });
        }
      for (const d of all.databases)
        if (!seen.has(d.id)) {
          seen.add(d.id);
          out.push({ id: d.id, title: d.title, icon: null });
        }
      setItems(out);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return items;
}

export default function DatabasePicker({
  target,
  onDone,
}: {
  target: DatabaseTemplateTarget;
  onDone: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { workspace, user } = useWorkspace();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [showAllExisting, setShowAllExisting] = useState(false);
  const [destination, setDestination] = useState<DatabaseTemplateTarget>(target);
  const [category, setCategory] = useState<string | null>(null);
  const [customizing, setCustomizing] = useState<DatabaseTemplate | null>(null);
  const [describing, setDescribing] = useState(false);
  const existing = useExistingSources();
  const needle = query.trim().toLowerCase();

  const categories = DATABASE_TEMPLATE_CATEGORIES.filter((c) =>
    DATABASE_TEMPLATES.some((t) => t.category === c.id),
  );
  const templates = useMemo(
    () =>
      DATABASE_TEMPLATES.filter(
        (t) => templateMatches(t, needle) && (needle || !category || t.category === category),
      ),
    [needle, category],
  );
  const sources = useMemo(
    () =>
      (existing ?? []).filter(
        (s) => !needle || (s.title || "Untitled").toLowerCase().includes(needle),
      ),
    [existing, needle],
  );
  const shownSources = showAllExisting ? sources.slice(0, 24) : sources.slice(0, EXISTING_PREVIEW);

  const choose = async (choice: Choice, key: string) => {
    if (busy) return;
    setBusy(key);
    try {
      const { replaces, ...where } = destination as DatabaseTemplateTarget & { replaces?: string };
      const res =
        "draft" in choice
          ? await apiPost<{ pageId: string }>("/api/ai/database-draft/create", {
              target: where,
              template: choice.draft,
            })
          : await apiPost<{ pageId: string }>("/api/databases/from-template", {
              target: where,
              ...choice,
            });
      const replaced = "pageId" in target ? null : (target.replaces ?? replaces ?? null);
      if (replaced) await retireBlank(replaced);
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
      onDone();
      if ("pageId" in destination) window.location.reload();
      else router.push(`/${res.pageId}`);
    } catch (e) {
      toast((e as Error).message || "Could not create the database", { tone: "error" });
      setBusy(null);
    }
  };

  if (describing)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <DialogPrimitive.Title className="sr-only">Describe your database</DialogPrimitive.Title>
        <DescribeDatabase
          busy={busy === "describe"}
          onBack={() => setDescribing(false)}
          onCreate={(draft) => void choose({ draft }, "describe")}
        />
      </div>
    );

  if (customizing)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <DialogPrimitive.Title className="sr-only">
          Customize {customizing.name}
        </DialogPrimitive.Title>
        <TemplateCustomizer
          template={customizing}
          busy={busy === customizing.id}
          onBack={() => setCustomizing(null)}
          onContinue={(features) =>
            void choose({ templateId: customizing.id, features }, customizing.id)
          }
        />
      </div>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DialogPrimitive.Title className="sr-only">New database</DialogPrimitive.Title>
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 py-3 sm:flex-nowrap sm:px-4">
        <DialogPrimitive.Close
          className="easel-hover easel-tap-target flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
          aria-label="Close"
        >
          <X size={16} />
        </DialogPrimitive.Close>
        <div className="flex min-w-0 items-center gap-1 text-[14px]">
          <span className="shrink-0 text-[var(--text-secondary)]">Add to</span>
          <Destination
            target={destination}
            onChange={setDestination}
            workspaceName={workspace.name}
            canPrivate={user.role !== "guest"}
          />
        </div>
        <div className="order-last flex w-full justify-center sm:order-none sm:flex-1">
          <label className="relative block w-full max-w-[440px]">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
              aria-hidden
            />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search templates and data sources"
              aria-label="Search templates and data sources"
              className="h-8 w-full rounded-[8px] bg-[var(--bg-input)] pl-8 pr-3 text-[14px] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border)] outline-none transition-shadow placeholder:text-[var(--text-tertiary)] focus:shadow-[var(--shadow-focus)]"
            />
          </label>
        </div>
        <Button
          variant="outline"
          className="ml-auto shrink-0 sm:ml-0"
          disabled={!!busy && busy !== "empty"}
          loading={busy === "empty"}
          onClick={() => void choose({ layout: "table" }, "empty")}
        >
          {busy === "empty" ? null : (
            <Table2 size={14} className="text-[var(--text-secondary)]" aria-hidden />
          )}
          Empty database
        </Button>
      </div>

      <div className="easel-scroll min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[920px] flex-col gap-8 px-4 pb-10 pt-4 sm:px-8">
          {sources.length || existing === null ? (
            <section>
              <h2 className="mb-3 flex items-center gap-1.5 text-[14px] font-semibold text-[var(--text-secondary)]">
                <ArrowUpRight size={16} aria-hidden />
                Existing data sources
              </h2>
              {existing === null ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Skeleton className="h-[188px]" radius={12} />
                  <Skeleton className="h-[188px]" radius={12} />
                </div>
              ) : (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {shownSources.map((s) => (
                      <ExistingCard
                        key={s.id}
                        source={s}
                        busy={busy === s.id}
                        onPick={() => void choose({ linkSourceId: s.id }, s.id)}
                      />
                    ))}
                  </div>
                  {sources.length > EXISTING_PREVIEW ? (
                    <button
                      type="button"
                      onClick={() => setShowAllExisting((v) => !v)}
                      aria-expanded={showAllExisting}
                      className="easel-hover -ml-2 mt-2 flex h-7 items-center rounded-[8px] px-2 text-[14px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)]"
                    >
                      {showAllExisting ? "Show fewer" : `Show all ${sources.length} data sources`}
                    </button>
                  ) : null}
                </>
              )}
            </section>
          ) : null}

          {needle ? null : <DescribeBanner onPick={() => setDescribing(true)} />}

          <section>
            <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
              <h2 className="text-[14px] font-semibold text-[var(--text-secondary)]">Templates</h2>
              {needle ? null : (
                <div
                  role="group"
                  aria-label="Template categories"
                  className="easel-scroll -mx-1 flex min-w-0 flex-1 gap-1 overflow-x-auto px-1"
                >
                  {[{ id: null, label: "All" }, ...categories].map((c) => (
                    <button
                      key={c.id ?? "all"}
                      type="button"
                      aria-pressed={category === c.id}
                      onClick={() => setCategory(c.id)}
                      className={cn(
                        "easel-hover h-7 shrink-0 whitespace-nowrap rounded-[8px] px-2 text-[14px]",
                        category === c.id
                          ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
                      )}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {templates.length ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {templates.map((t) => (
                  <TemplateCard
                    key={t.id}
                    title={t.name}
                    emoji={t.emoji}
                    description={t.description}
                    tint={t.tint}
                    badge={t.sources.length > 1 ? `${t.sources.length} sources` : undefined}
                    busy={busy === t.id}
                    onPick={() => setCustomizing(t)}
                    menu={[
                      {
                        type: "item",
                        label: "Customize",
                        icon: <Eye size={15} />,
                        onSelect: () => setCustomizing(t),
                      },
                      {
                        type: "item",
                        label: "Use template",
                        icon: <FilePlus size={15} />,
                        onSelect: () =>
                          void choose({ templateId: t.id, features: defaultFeatures(t) }, t.id),
                      },
                    ]}
                  >
                    <DatabaseThumbnail template={t} />
                  </TemplateCard>
                ))}
              </div>
            ) : (
              <EmptyState
                compact
                icon={<Search size={16} />}
                title={`No templates match “${query.trim()}”`}
                description="Try a different word, or start from an empty database."
              />
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function Destination({
  target,
  onChange,
  workspaceName,
  canPrivate,
}: {
  target: DatabaseTemplateTarget;
  onChange: (next: DatabaseTemplateTarget) => void;
  workspaceName: string;
  canPrivate: boolean;
}) {
  const [teamspaces, setTeamspaces] = useState<Teamspace[] | null>(null);
  const [pageTitle, setPageTitle] = useState<string | null>(null);
  const pageId =
    "pageId" in target ? target.pageId : target.parentType === "page" ? target.parentId : null;

  useEffect(() => {
    if ("pageId" in target) return;
    apiGet<{ teamspaces: Teamspace[] }>("/api/teamspaces")
      .then((r) => setTeamspaces(r.teamspaces))
      .catch(() => setTeamspaces([]));
  }, ["pageId" in target]);

  useEffect(() => {
    if (!pageId) return;
    apiGet<{ pages: { id: string; title: string }[] }>(`/api/pages/lookup?ids=${pageId}`)
      .then((r) => setPageTitle(r.pages[0]?.title || "Untitled"))
      .catch(() => setPageTitle("Untitled"));
  }, [pageId]);

  const label =
    "pageId" in target
      ? (pageTitle ?? "This page")
      : target.parentType === "workspace_private"
        ? "Private"
        : target.parentType === "teamspace"
          ? (teamspaces?.find((t) => t.id === target.parentId)?.name ?? workspaceName)
          : (pageTitle ?? "Page");
  const icon =
    "pageId" in target || target.parentType === "page" ? null : target.parentType ===
      "workspace_private" ? (
      <Lock size={14} />
    ) : (
      <Users size={14} />
    );

  if ("pageId" in target)
    return (
      <span className="flex min-w-0 items-center gap-1 font-medium">
        <span className="truncate">{label}</span>
      </span>
    );

  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          type="button"
          className="easel-hover flex h-7 min-w-0 items-center gap-1 rounded-[8px] px-1.5 font-medium hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]"
        >
          {icon}
          <span className="max-w-[180px] truncate">{label}</span>
          <ChevronDown size={14} className="shrink-0 text-[var(--text-tertiary)]" />
        </button>
      </MenuTrigger>
      <MenuContent align="start" className="w-[240px]">
        {target.parentType === "page" ? (
          <MenuItem onSelect={() => onChange(target)}>{pageTitle ?? "Page"}</MenuItem>
        ) : null}
        {canPrivate ? (
          <MenuItem
            icon={<Lock size={15} />}
            onSelect={() => onChange({ parentType: "workspace_private", parentId: null })}
          >
            Private
          </MenuItem>
        ) : null}
        {(teamspaces ?? []).map((t) => (
          <MenuItem
            key={t.id}
            icon={<Users size={15} />}
            onSelect={() => onChange({ parentType: "teamspace", parentId: t.id })}
          >
            {t.name}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

function CardShell({
  title,
  subtitle,
  tint,
  busy,
  onPick,
  menu,
  children,
}: {
  title: string;
  subtitle?: string;
  tint?: string;
  busy?: boolean;
  onPick: () => void;
  menu?: MenuInput[];
  children: React.ReactNode;
}) {
  return (
    <EntriesContextMenu entries={menu ?? []}>
      <button
        type="button"
        onClick={onPick}
        disabled={busy}
        className={cn(
          "group relative flex h-[188px] flex-col overflow-hidden rounded-[12px] text-left shadow-[inset_0_0_0_1px_var(--border)] outline-none transition-shadow disabled:pointer-events-none disabled:opacity-60",
          "hover:shadow-[inset_0_0_0_1px_var(--border-strong),var(--shadow-card-hover)] focus-visible:shadow-[var(--shadow-focus)] data-[state=open]:shadow-[inset_0_0_0_1px_var(--border-strong),var(--shadow-card-hover)]",
        )}
        style={{ background: tint ? bgColorVar(tint) : "var(--bg-secondary)" }}
      >
        <div className="px-5 pb-3 pt-4">
          <div className="flex items-center gap-2 text-[14px] font-semibold leading-[20px]">
            <span className="truncate">{title}</span>
            {busy ? <Loader2 size={14} className="easel-spin shrink-0" aria-hidden /> : null}
          </div>
          {subtitle ? (
            <div className="mt-0.5 truncate text-[13px] leading-[18px] text-[var(--text-secondary)]">
              {subtitle}
            </div>
          ) : null}
        </div>
        <div className="relative ml-5 flex-1 overflow-hidden rounded-tl-[8px] bg-[var(--bg-primary)] px-4 pt-3 shadow-[inset_0_0_0_1px_var(--border)] transition-transform duration-200 ease-[var(--ease-out)] group-hover:-translate-y-0.5 motion-reduce:transition-none">
          {children}
        </div>
      </button>
    </EntriesContextMenu>
  );
}

function Bar({ width = 64 }: { width?: number }) {
  return (
    <span
      className="block h-[7px] rounded-full bg-[var(--bg-active)]"
      style={{ width: `${width}%` }}
    />
  );
}

function PreviewGrid({
  icon,
  title,
  columns,
  rows,
}: {
  icon: React.ReactNode;
  title: string;
  columns: { name: string; type: string }[];
  rows: React.ReactNode[][];
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-w-0 items-center gap-1.5 text-[14px] font-semibold">
        {icon}
        <span className="truncate">{title}</span>
      </div>
      <div className="grid grid-cols-3 gap-3 text-[12px] text-[var(--text-tertiary)]">
        {columns.map((c, i) => (
          <span key={`${c.name}-${i}`} className="flex min-w-0 items-center gap-1">
            <Icon name={propertyIcons[c.type] ?? "Square"} size={12} className="shrink-0" />
            <span className="truncate">{c.name}</span>
          </span>
        ))}
      </div>
      {rows.map((cells, r) => (
        <div
          key={r}
          className="grid grid-cols-3 items-center gap-3 border-t border-[var(--border)] pt-2"
        >
          {cells.map((cell, c) => (
            <span key={c} className="flex min-w-0 items-center">
              {cell}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

function ExistingCard({
  source,
  busy,
  onPick,
}: {
  source: ExistingSource;
  busy: boolean;
  onPick: () => void;
}) {
  const [schema, setSchema] = useState<DatabaseDTO | null>(null);
  useEffect(() => {
    let cancelled = false;
    apiGet<DatabaseDTO>(`/api/databases/${source.id}`)
      .then((r) => !cancelled && setSchema(r))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [source.id]);
  const props = schema?.properties ?? [];
  const title = props.find((p) => p.type === "title");
  const columns = [
    { name: title?.name ?? "Name", type: "title" },
    ...props
      .filter((p) => p.type !== "title")
      .slice(0, 2)
      .map((p) => ({ name: p.name, type: p.type })),
  ];
  const rows = [0, 1, 2].map((r) =>
    columns.map((column, c) =>
      column.type === "person" ? (
        <span key={c} className="flex items-center gap-1.5">
          <span className="h-4 w-4 shrink-0 rounded-full bg-[var(--bg-active)]" />
          <Bar width={50} />
        </span>
      ) : (
        <Bar key={c} width={c === 0 ? 70 - r * 10 : 50 + ((r + c) % 3) * 14} />
      ),
    ),
  );
  const extra = (schema?.sources?.length ?? 1) - 1;
  const links = useLinkActions();
  return (
    <CardShell
      menu={[
        { type: "item", label: "Link as a view", icon: <FilePlus size={15} />, onSelect: onPick },
        { type: "separator" },
        {
          type: "item",
          label: "Open in new tab",
          icon: <ExternalLink size={15} />,
          onSelect: () => links.openInNewTab(`/${source.id}`),
        },
        {
          type: "item",
          label: "Copy link",
          icon: <Link2 size={15} />,
          onSelect: () => void links.copyLink(`/${source.id}`),
        },
      ]}
      title={source.title || "Untitled"}
      subtitle={
        extra > 0 ? `${extra + 1} data sources · linked view` : "Show it here as a linked view"
      }
      busy={busy}
      onPick={onPick}
    >
      <PreviewGrid
        icon={
          <span className="flex items-center text-[var(--text-secondary)]">
            <PageIcon icon={source.icon ?? schema?.icon} size={15} kind="database" />
            <ArrowUpRight size={11} strokeWidth={2.5} className="-ml-0.5 self-end" aria-hidden />
          </span>
        }
        title={source.title || "Untitled"}
        columns={columns}
        rows={rows}
      />
    </CardShell>
  );
}
