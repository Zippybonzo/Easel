"use client";

import { type PickedDatabase, SourcePicker } from "@/database/ui/source-picker";
import { CHART_TYPES } from "@/database/views/chart/chart-types";
import { apiPatch, apiPost } from "@/lib/fetcher";
import { iconButtonSmClass } from "@/ui/button";
import { BarChart3, ChevronLeft, Loader2 } from "@/ui/icons";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { SkeletonChain } from "@/ui/reveal";
import { DatabaseViewSkeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { clearFreshBlock, isFreshBlock, useEaselEditorContext } from "./editor-context";

const DatabaseSurface = dynamic(
  () => import("@/database/database-surface").then((m) => m.DatabaseSurface),
  {
    ssr: false,
    loading: () => (
      <SkeletonChain>
        <DatabaseViewSkeleton layout="chart" rows={4} />
      </SkeletonChain>
    ),
  },
);

type ChartType = (typeof CHART_TYPES)[number]["type"];
type CreatedView = {
  id: string;
  databaseId: string;
  containerId?: string | null;
  options?: Record<string, unknown>;
};

/**
 * A chart of an existing database, embedded in a page. The block owns a chart view of its
 * own, so its type, axes and filters never touch the database's own views.
 */
function ChartPicker({ block, editor }: { block: any; editor: any }) {
  const [open, setOpen] = useState(() => editor.isEditable && isFreshBlock(block.id));
  const [picked, setPicked] = useState<PickedDatabase | null>(null);
  const [busy, setBusy] = useState(false);
  const { pageId } = useEaselEditorContext();
  const { toast } = useToast();

  useEffect(() => () => clearFreshBlock(block.id), [block.id]);

  const create = async (db: PickedDatabase, chartType: ChartType) => {
    if (busy) return;
    setBusy(true);
    try {
      const { view } = await apiPost<{ view: CreatedView }>(`/api/databases/${db.id}/views`, {
        layout: "chart",
        ownerBlockId: block.id,
        ownerPageId: pageId,
      });
      if (chartType !== "bar")
        await apiPatch(`/api/views/${view.id}`, {
          options: { ...(view.options ?? {}), chartType },
        });
      setOpen(false);
      editor.updateBlock(block.id, { props: { databaseId: db.id, viewId: view.id } });
    } catch (e) {
      toast((e as Error).message || "Couldn’t create the chart", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={(next) => setOpen(next && editor.isEditable)}>
      <PopoverTrigger asChild>
        <button
          type="button"
          contentEditable={false}
          disabled={!editor.isEditable || busy}
          aria-busy={busy || undefined}
          className="easel-block-placeholder disabled:cursor-default"
        >
          {busy ? (
            <Loader2 size={16} className="easel-spin shrink-0 text-[var(--text-tertiary)]" />
          ) : (
            <BarChart3 size={16} className="shrink-0 text-[var(--text-tertiary)]" />
          )}
          {busy ? "Creating chart…" : "Choose a database to chart"}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[380px] p-0"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {picked ? (
          <div className="flex flex-col p-1.5">
            <div className="flex h-[34px] items-center gap-1.5 px-0.5">
              <Tooltip label="Choose another database">
                <button
                  type="button"
                  aria-label="Choose another database"
                  onClick={() => setPicked(null)}
                  className={iconButtonSmClass}
                >
                  <ChevronLeft size={16} />
                </button>
              </Tooltip>
              <PageIcon icon={picked.icon} size={16} kind="database" />
              <span className="min-w-0 flex-1 truncate text-[14px] font-medium">
                {picked.title}
              </span>
              {busy ? (
                <Loader2 size={14} className="easel-spin shrink-0 text-[var(--text-tertiary)]" />
              ) : null}
            </div>
            <div className="px-1.5 pb-1 pt-0.5 text-[12px] font-medium text-[var(--text-tertiary)]">
              Choose a chart
            </div>
            <div role="listbox" aria-label="Chart types" className="grid grid-cols-4 gap-1">
              {CHART_TYPES.map(({ type, label, Icon }) => (
                <button
                  key={type}
                  type="button"
                  role="option"
                  aria-selected={false}
                  disabled={busy}
                  onClick={() => void create(picked, type)}
                  className="easel-hover flex h-[64px] flex-col items-center justify-center gap-1.5 rounded-[6px] text-[12px] font-medium text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)] disabled:opacity-40"
                >
                  <Icon size={16} />
                  {label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <SourcePicker
            title="Chart data from"
            placeholder="Search for a database…"
            onSelect={setPicked}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function ChartEmbedView({ block, editor }: { block: any; editor: any }) {
  const router = useRouter();
  const { pageId } = useEaselEditorContext();
  const databaseId = block.props.databaseId as string;
  return (
    <DatabaseSurface
      databaseId={databaseId}
      initialViewId={block.props.viewId || undefined}
      inline
      linked
      chartOnly
      ownerBlockId={block.id}
      ownerPageId={pageId}
      readOnly={!editor.isEditable}
      chartEmbed={{
        title: block.props.title ?? "",
        onTitleChange: editor.isEditable
          ? (title) => editor.updateBlock(block.id, { props: { title } })
          : undefined,
        onOpenSource: () => router.push(`/${databaseId}`),
      }}
    />
  );
}

export const ChartBlock = createReactBlockSpec(
  {
    type: "chart",
    propSchema: {
      ...defaultProps,
      databaseId: { default: "" },
      viewId: { default: "" },
      title: { default: "" },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => (
      <div contentEditable={false} className="my-2 w-full">
        {block.props.databaseId ? (
          <ChartEmbedView block={block} editor={editor} />
        ) : (
          <ChartPicker block={block} editor={editor} />
        )}
      </div>
    ),
  },
);
