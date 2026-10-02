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
import { Building2, ExternalLink, Eye, FilePlus, FileText, Link2 } from "@/ui/icons";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useLinkActions } from "../app/page-actions";
import { useWorkspace } from "../app/providers";
import { Button } from "../button";
import { EntriesContextMenu } from "../menu-entries";
import { PageIcon, type PageIconValue } from "../page-icon";
import { Skeleton } from "../skeleton";
import { useToast } from "../toast";

const ReadOnlyEditor = dynamic(() => import("@/editor/editor").then((m) => m.ReadOnlyEditor), {
  ssr: false,
  loading: () => <Skeleton className="h-32 w-full" />,
});

export type TemplateTarget =
  | { pageId: string }
  | { parentType: "teamspace" | "page" | "workspace_private"; parentId: string | null };

type WorkspaceTemplate = { id: string; title: string; icon: PageIconValue };

type Selection = { kind: "built-in"; id: string } | { kind: "workspace"; id: string };

const WORKSPACE = "workspace";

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
    <div className="px-2 pt-8">
      <div className="mb-4 px-[54px] text-[36px] leading-[1.2] font-bold tracking-[-0.01em]">
        <span className="mr-2">{template.emoji}</span>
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
    <div className="px-2 pt-8">
      <div className="mb-4 flex items-center gap-2 px-[54px] text-[36px] leading-[1.2] font-bold tracking-[-0.01em]">
        <PageIcon icon={template.icon} size={34} />
        {template.title || "Untitled"}
      </div>
      {blocks ? (
        <ReadOnlyEditor key={template.id} content={blocks} />
      ) : (
        <Skeleton className="mx-[54px] h-32" />
      )}
    </div>
  );
}

export function TemplateGallery({
  target,
  onDone,
  className,
}: {
  target: TemplateTarget;
  onDone?: () => void;
  className?: string;
}) {
  const { user } = useWorkspace();
  const { toast } = useToast();
  const router = useRouter();
  const [category, setCategory] = useState<string>(TEMPLATE_CATEGORIES[0]!.id);
  const [selection, setSelection] = useState<Selection>({
    kind: "built-in",
    id: BUILT_IN_TEMPLATES[0]!.id,
  });
  const [busy, setBusy] = useState(false);
  const member = user.role !== "guest";
  const workspaceTemplates = useWorkspaceTemplates(member);

  const visibleBuiltIn = BUILT_IN_TEMPLATES.filter((t) => t.category === category);
  const showingWorkspace = category === WORKSPACE;

  useEffect(() => {
    if (showingWorkspace) {
      const first = workspaceTemplates?.[0];
      if (first) setSelection({ kind: "workspace", id: first.id });
    } else if (visibleBuiltIn[0]) setSelection({ kind: "built-in", id: visibleBuiltIn[0].id });
  }, [category, showingWorkspace, workspaceTemplates === null]);

  const selectedBuiltIn =
    selection.kind === "built-in" ? BUILT_IN_TEMPLATES.find((t) => t.id === selection.id) : null;
  const selectedWorkspace =
    selection.kind === "workspace" ? workspaceTemplates?.find((t) => t.id === selection.id) : null;
  const canUse = !!(selectedBuiltIn || selectedWorkspace);
  const links = useLinkActions();

  const use = async (chosen: Selection = selection) => {
    const exists =
      chosen.kind === "built-in"
        ? BUILT_IN_TEMPLATES.some((t) => t.id === chosen.id)
        : !!workspaceTemplates?.some((t) => t.id === chosen.id);
    if (!exists || busy) return;
    setBusy(true);
    try {
      const body =
        chosen.kind === "built-in" ? { templateId: chosen.id } : { sourcePageId: chosen.id };
      if ("pageId" in target) {
        await apiPost(`/api/pages/${target.pageId}/apply-template`, body);
        window.dispatchEvent(new Event("easel:sidebar-refresh"));
        onDone?.();
        window.location.reload();
        return;
      }
      const page = await apiPost<{ id: string }>("/api/pages", target);
      await apiPost(`/api/pages/${page.id}/apply-template`, body);
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
      onDone?.();
      router.push(`/${page.id}`);
    } catch (e) {
      toast((e as Error).message || "Could not use this template", { tone: "error" });
      setBusy(false);
    }
  };

  const menuFor = (chosen: Selection): MenuInput[] => [
    {
      type: "item",
      label: "Use template",
      icon: <FilePlus size={15} />,
      onSelect: () => void use(chosen),
    },
    {
      type: "item",
      label: "Preview",
      icon: <Eye size={15} />,
      onSelect: () => setSelection(chosen),
    },
    chosen.kind === "workspace" && { type: "separator" },
    chosen.kind === "workspace" && {
      type: "item",
      label: "Open original page",
      icon: <ExternalLink size={15} />,
      onSelect: () => links.openInNewTab(`/${chosen.id}`),
    },
    chosen.kind === "workspace" && {
      type: "item",
      label: "Copy link",
      icon: <Link2 size={15} />,
      onSelect: () => void links.copyLink(`/${chosen.id}`),
    },
  ];

  const categories = [
    ...TEMPLATE_CATEGORIES,
    ...(member ? [{ id: WORKSPACE, label: "Workspace templates" }] : []),
  ];

  return (
    <div className={cn("flex min-h-0 flex-col md:flex-row", className)}>
      <nav
        aria-label="Template categories"
        className="easel-scroll flex shrink-0 gap-0.5 overflow-x-auto border-b border-[var(--border)] p-2 md:w-[188px] md:flex-col md:overflow-y-auto md:border-b-0 md:border-r"
      >
        <div className="hidden px-2 pb-1 pt-2 text-[12px] font-medium text-[var(--text-tertiary)] md:block">
          Templates
        </div>
        {categories.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setCategory(c.id)}
            aria-current={category === c.id ? "true" : undefined}
            className={cn(
              "easel-hover flex h-[30px] shrink-0 items-center gap-2 rounded-[8px] px-2 text-left text-[14px] whitespace-nowrap",
              category === c.id
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]",
            )}
          >
            {c.id === WORKSPACE ? <Building2 size={14} /> : null}
            {c.label}
          </button>
        ))}
      </nav>

      <div className="easel-scroll flex max-h-[180px] shrink-0 flex-row gap-1 overflow-x-auto border-b border-[var(--border)] p-2 md:max-h-none md:w-[224px] md:flex-col md:overflow-y-auto md:border-b-0 md:border-r">
        {showingWorkspace ? (
          workspaceTemplates === null ? (
            <Skeleton className="h-8 w-full" />
          ) : workspaceTemplates.length ? (
            workspaceTemplates.map((t) => (
              <TemplateRow
                key={t.id}
                active={selection.kind === "workspace" && selection.id === t.id}
                menu={menuFor({ kind: "workspace", id: t.id })}
                onClick={() => setSelection({ kind: "workspace", id: t.id })}
                icon={<PageIcon icon={t.icon} size={16} />}
                label={t.title || "Untitled"}
              />
            ))
          ) : (
            <p className="px-2 py-3 text-[13px] leading-[1.5] text-[var(--text-tertiary)]">
              No workspace templates yet. Open a page's menu and choose Use as template.
            </p>
          )
        ) : (
          visibleBuiltIn.map((t) => (
            <TemplateRow
              key={t.id}
              active={selection.kind === "built-in" && selection.id === t.id}
              menu={menuFor({ kind: "built-in", id: t.id })}
              onClick={() => setSelection({ kind: "built-in", id: t.id })}
              icon={<span className="text-[15px] leading-none">{t.emoji}</span>}
              label={t.name}
            />
          ))
        )}
        {!showingWorkspace && !visibleBuiltIn.length ? (
          <p className="px-2 py-3 text-[13px] text-[var(--text-tertiary)]">
            No templates in this category yet.
          </p>
        ) : null}
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="easel-scroll min-h-[280px] flex-1 overflow-y-auto">
          {selectedBuiltIn ? (
            <BuiltInPreview template={selectedBuiltIn} />
          ) : selectedWorkspace ? (
            <WorkspacePreview template={selectedWorkspace} />
          ) : (
            <div className="flex h-full min-h-[280px] flex-col items-center justify-center gap-2 text-[var(--text-tertiary)]">
              <FileText size={28} />
              <span className="text-[14px]">Select a template to preview it</span>
            </div>
          )}
        </div>
        <div className="flex items-center gap-3 border-t border-[var(--border)] px-4 py-3">
          <p className="min-w-0 flex-1 truncate text-[13px] text-[var(--text-secondary)]">
            {selectedBuiltIn?.description ??
              (selectedWorkspace ? "Copies this page, including its sub-pages and databases." : "")}
          </p>
          <Button variant="primary" disabled={!canUse || busy} onClick={() => void use()}>
            {busy ? "Adding…" : "Use template"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function TemplateRow({
  active,
  onClick,
  icon,
  label,
  menu,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  menu?: MenuInput[];
}) {
  return (
    <EntriesContextMenu entries={menu ?? []}>
      <button
        type="button"
        onClick={onClick}
        aria-current={active ? "true" : undefined}
        className={cn(
          "easel-hover flex h-[32px] w-full shrink-0 items-center gap-2 rounded-[8px] px-2 text-left text-[14px] md:w-full",
          active
            ? "bg-[var(--bg-active)] font-medium"
            : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]",
        )}
      >
        <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center">{icon}</span>
        <span className="truncate">{label}</span>
      </button>
    </EntriesContextMenu>
  );
}
