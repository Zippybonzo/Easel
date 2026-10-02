"use client";

import type { DatabaseDTO } from "@/database/types";
import { propertyIcons } from "@/database/ui/layout-meta";
import { cn } from "@/lib/cn";
import { bgColorVar, chipTextVar, chipVar } from "@/lib/colors";
import { apiGet, apiPost } from "@/lib/fetcher";
import type { MenuInput } from "@/lib/menu-entries";
import {
  DATABASE_TEMPLATES,
  type DatabaseLayout,
  type DatabaseTemplate,
} from "@/templates/databases";
import {
  ArrowUpRight,
  ChevronDown,
  ExternalLink,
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
import { Dialog, DialogContent } from "../dialog";
import { Icon } from "../icon";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../menu";
import { EntriesContextMenu } from "../menu-entries";
import { PageIcon } from "../page-icon";
import { Skeleton } from "../skeleton";
import { useToast } from "../toast";

export const OPEN_DATABASE_TEMPLATES_EVENT = "easel:open-database-templates";

export type DatabaseTemplateTarget =
  | { pageId: string }
  | { parentType: "teamspace" | "page" | "workspace_private"; parentId: string | null };

export function openDatabaseTemplates(target: DatabaseTemplateTarget) {
  window.dispatchEvent(new CustomEvent(OPEN_DATABASE_TEMPLATES_EVENT, { detail: target }));
}

type ExistingSource = { id: string; title: string; icon: any };
type Teamspace = { id: string; name: string; icon: string | null };
type Choice = { templateId: string } | { layout: DatabaseLayout } | { linkSourceId: string };

const EXISTING_PREVIEW = 4;

export function DatabaseTemplatesHost() {
  const [target, setTarget] = useState<DatabaseTemplateTarget | null>(null);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<DatabaseTemplateTarget | undefined>).detail;
      setTarget(detail ?? { parentType: "workspace_private", parentId: null });
    };
    window.addEventListener(OPEN_DATABASE_TEMPLATES_EVENT, handler);
    return () => window.removeEventListener(OPEN_DATABASE_TEMPLATES_EVENT, handler);
  }, []);

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && setTarget(null)}>
      <DialogContent
        maxWidth={1040}
        fullScreenOnMobile
        hideClose
        className="flex h-[min(780px,88vh)] flex-col"
        aria-describedby={undefined}
      >
        {target ? (
          <DatabasePicker
            key={"pageId" in target ? target.pageId : `${target.parentType}:${target.parentId}`}
            target={target}
            onDone={() => setTarget(null)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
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

function DatabasePicker({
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
  const existing = useExistingSources();
  const needle = query.trim().toLowerCase();

  const templates = useMemo(
    () =>
      DATABASE_TEMPLATES.filter(
        (t) =>
          !needle ||
          t.name.toLowerCase().includes(needle) ||
          t.description.toLowerCase().includes(needle) ||
          t.sources.some((s) => s.title.toLowerCase().includes(needle)),
      ),
    [needle],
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
      const res = await apiPost<{ pageId: string }>("/api/databases/from-template", {
        target: destination,
        ...choice,
      });
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
      onDone();
      if ("pageId" in destination) window.location.reload();
      else router.push(`/${res.pageId}`);
    } catch (e) {
      toast((e as Error).message || "Could not create the database", { tone: "error" });
      setBusy(null);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DialogPrimitive.Title className="sr-only">New database</DialogPrimitive.Title>
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 py-3 sm:flex-nowrap sm:px-4">
        <DialogPrimitive.Close
          className="easel-hover flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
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
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
            />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search templates and data sources"
              className="h-9 w-full rounded-[10px] bg-[var(--bg-input)] pl-9 pr-3 text-[14px] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border)] outline-none placeholder:text-[var(--text-tertiary)] focus:shadow-[var(--shadow-focus)]"
            />
          </label>
        </div>
        <button
          type="button"
          disabled={!!busy}
          onClick={() => void choose({ layout: "table" }, "empty")}
          className="easel-hover ml-auto flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] px-2.5 text-[14px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-60 sm:ml-0"
        >
          {busy === "empty" ? (
            <Loader2 size={15} className="animate-spin" />
          ) : (
            <Table2 size={15} className="text-[var(--text-secondary)]" />
          )}
          Empty database
        </button>
      </div>

      <div className="easel-scroll min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[920px] flex-col gap-8 px-4 pb-10 pt-4 sm:px-8">
          {sources.length || existing === null ? (
            <section>
              <h2 className="mb-3 flex items-center gap-1.5 text-[15px] font-semibold text-[var(--text-secondary)]">
                <ArrowUpRight size={17} strokeWidth={2.25} />
                Existing data sources
              </h2>
              {existing === null ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Skeleton className="h-[168px] rounded-[14px]" />
                  <Skeleton className="h-[168px] rounded-[14px]" />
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
                      className="easel-hover mt-3 rounded-[8px] px-2 py-1 text-[14px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    >
                      {showAllExisting ? "Show less" : "Show more"}
                    </button>
                  ) : null}
                </>
              )}
            </section>
          ) : null}

          <section>
            <h2 className="mb-3 text-[15px] font-semibold text-[var(--text-secondary)]">
              Templates
            </h2>
            {templates.length ? (
              <div className="grid gap-4 sm:grid-cols-2">
                {templates.map((t) => (
                  <TemplateCard
                    key={t.id}
                    template={t}
                    busy={busy === t.id}
                    onPick={() => void choose({ templateId: t.id }, t.id)}
                  />
                ))}
              </div>
            ) : (
              <p className="rounded-[12px] bg-[var(--bg-hover)] px-4 py-6 text-center text-[14px] text-[var(--text-tertiary)]">
                Nothing matches “{query.trim()}”. Start from an empty database instead.
              </p>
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
          className="easel-hover flex min-w-0 items-center gap-1 rounded-[6px] px-1.5 py-0.5 font-medium hover:bg-[var(--bg-hover)]"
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
          "easel-hover group relative flex h-[188px] flex-col overflow-hidden rounded-[14px] text-left shadow-[inset_0_0_0_1px_var(--border)] outline-none transition-shadow",
          "hover:shadow-[inset_0_0_0_1px_var(--border-strong),var(--shadow-card-hover)] focus-visible:shadow-[var(--shadow-focus)]",
        )}
        style={{ background: tint ? bgColorVar(tint) : "var(--bg-secondary)" }}
      >
        <div className="px-5 pb-3 pt-4">
          <div className="flex items-center gap-2 text-[16px] font-semibold leading-[22px]">
            <span className="truncate">{title}</span>
            {busy ? <Loader2 size={14} className="shrink-0 animate-spin" /> : null}
          </div>
          {subtitle ? (
            <div className="mt-0.5 truncate text-[14px] leading-[20px] text-[var(--text-secondary)]">
              {subtitle}
            </div>
          ) : null}
        </div>
        <div className="relative ml-5 flex-1 overflow-hidden rounded-tl-[10px] bg-[var(--bg-primary)] px-4 pt-3 opacity-95 shadow-[inset_0_0_0_1px_var(--border)] transition-transform duration-200 group-hover:-translate-y-0.5">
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

function TemplateCard({
  template,
  busy,
  onPick,
}: {
  template: DatabaseTemplate;
  busy: boolean;
  onPick: () => void;
}) {
  const [source] = template.sources;
  const columns = [
    { name: "Name", type: "title" },
    ...source.properties.slice(0, 2).map((p) => ({ name: p.name, type: p.type })),
  ];
  const sample = [0, 1, 2].map((i) => source.rows?.[i]);
  const rows = sample.map((row, r) =>
    columns.map((column, c) => {
      if (c === 0)
        return row ? (
          <span key={c} className="truncate text-[12px] text-[var(--text-primary)]">
            {row.title}
          </span>
        ) : (
          <Bar key={c} width={70 - r * 10} />
        );
      const property = source.properties.find((p) => p.name === column.name);
      const value = row?.values?.[column.name];
      if (property?.type === "person")
        return (
          <span key={c} className="flex items-center gap-1.5">
            <span className="h-4 w-4 shrink-0 rounded-full bg-[var(--bg-active)]" />
            <Bar width={50} />
          </span>
        );
      const option = property?.options?.find((o) => o.name === value);
      if (option)
        return (
          <span
            key={c}
            className="truncate rounded-[4px] px-1.5 text-[11px] leading-[18px]"
            style={{
              background: chipVar(option.color ?? "default"),
              color: chipTextVar(option.color ?? "default"),
            }}
          >
            {option.name}
          </span>
        );
      return <Bar key={c} width={55 + ((r + c) % 3) * 12} />;
    }),
  );
  const subtitle =
    template.sources.length > 1
      ? `${template.sources.length} data sources · ${template.sources.map((s) => s.title).join(", ")}`
      : template.description;
  return (
    <CardShell
      title={`${template.emoji}  ${template.name}`}
      subtitle={subtitle}
      tint={template.tint}
      busy={busy}
      onPick={onPick}
      menu={[
        { type: "item", label: "Use template", icon: <FilePlus size={15} />, onSelect: onPick },
      ]}
    >
      <PreviewGrid
        icon={<span className="text-[14px] leading-none">{source.emoji ?? template.emoji}</span>}
        title={source.title}
        columns={columns}
        rows={rows}
      />
    </CardShell>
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
      title={source.title || "Untitled"}
      subtitle={
        extra > 0 ? `${extra + 1} data sources · linked view` : "Show it here as a linked view"
      }
      busy={busy}
      onPick={onPick}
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
    >
      <PreviewGrid
        icon={
          <span className="flex items-center text-[var(--text-secondary)]">
            <PageIcon icon={source.icon ?? schema?.icon} size={15} kind="database" />
            <ArrowUpRight size={11} strokeWidth={2.5} className="-ml-0.5 self-end" />
          </span>
        }
        title={source.title || "Untitled"}
        columns={columns}
        rows={rows}
      />
    </CardShell>
  );
}
