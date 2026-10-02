"use client";

import { apiGet, apiPost } from "@/lib/fetcher";
import { Database, Loader2 } from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { clearFreshBlock, isFreshBlock } from "./editor-context";
import { SearchList, type SearchTarget } from "./search-list";

const DatabaseSurface = dynamic(
  () => import("@/database/database-surface").then((m) => m.DatabaseSurface),
  { ssr: false, loading: () => <Skeleton className="h-48 w-full" /> },
);

const props = {
  ...defaultProps,
  databaseId: { default: "" },
  viewId: { default: "" },
  title: { default: "" },
};

export const ChildDatabase = createReactBlockSpec(
  { type: "childDatabase", propSchema: props, content: "none" },
  {
    render: ({ block, editor }) =>
      block.props.databaseId ? (
        <div contentEditable={false} className="my-2 w-full">
          <DatabaseSurface
            databaseId={block.props.databaseId}
            initialViewId={block.props.viewId || undefined}
            inline
            ownerBlockId={null}
            readOnly={!editor.isEditable}
          />
        </div>
      ) : (
        <div
          contentEditable={false}
          className="rounded-[4px] bg-[var(--bg-hover)] px-3 py-4 text-[14px] text-[var(--text-tertiary)]"
        >
          Creating database…
        </div>
      ),
  },
);

type ViewLite = { id: string; layout: string; isDefault?: boolean; name?: string };

async function linkDatabase(blockId: string, target: SearchTarget) {
  const source = await apiGet<{ title: string; views: ViewLite[] }>(`/api/databases/${target.id}`);
  const base = source.views.find((v) => v.isDefault) ?? source.views[0];
  try {
    const created = await apiPost<{ view: ViewLite }>(`/api/databases/${target.id}/views`, {
      layout: base?.layout ?? "table",
      name: base?.name,
      ownerBlockId: blockId,
    });
    return { databaseId: target.id, viewId: created.view.id, title: source.title || target.title };
  } catch {
    return { databaseId: target.id, viewId: base?.id ?? "", title: source.title || target.title };
  }
}

function LinkedDatabasePicker({ block, editor }: { block: any; editor: any }) {
  const [open, setOpen] = useState(() => editor.isEditable && isFreshBlock(block.id));
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();

  useEffect(() => () => clearFreshBlock(block.id), [block.id]);

  const choose = async (target: SearchTarget) => {
    setOpen(false);
    setBusy(true);
    try {
      const props = await linkDatabase(block.id, target);
      editor.updateBlock(block, { props });
    } catch (e) {
      toast((e as Error).message || "Could not link that database", { tone: "error" });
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
          className="easel-hover flex w-full items-center gap-2 rounded-[8px] bg-[var(--bg-hover)] px-3 py-3 text-left text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] disabled:cursor-default"
        >
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Database size={16} />}
          {busy ? "Linking database…" : "Select a data source for this linked view"}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[340px] p-0" onOpenAutoFocus={(e) => e.preventDefault()}>
        <SearchList kind="database" placeholder="Link to a database…" onSelect={choose} />
      </PopoverContent>
    </Popover>
  );
}

function LinkedDatabaseView({ block, editor }: { block: any; editor: any }) {
  const [owner, setOwner] = useState<string | null | undefined>(undefined);
  const databaseId = block.props.databaseId as string;

  useEffect(() => {
    let cancelled = false;
    apiGet<{ views: ViewLite[] }>(`/api/databases/${databaseId}/views?ownerBlockId=${block.id}`)
      .then((r) => !cancelled && setOwner(r.views.length ? block.id : null))
      .catch(() => !cancelled && setOwner(null));
    return () => {
      cancelled = true;
    };
  }, [databaseId, block.id]);

  if (owner === undefined) return <Skeleton className="h-48 w-full" />;
  return (
    <DatabaseSurface
      key={`${databaseId}:${owner ?? "source"}`}
      databaseId={databaseId}
      initialViewId={block.props.viewId || undefined}
      inline
      linked
      ownerBlockId={owner}
      readOnly={!editor.isEditable}
      onViewChange={(viewId) => {
        if (!editor.isEditable || viewId === block.props.viewId) return;
        const current = editor.getBlock(block.id);
        if (current && current.props.viewId !== viewId)
          editor.updateBlock(block.id, { props: { viewId } });
      }}
    />
  );
}

export const LinkedDatabase = createReactBlockSpec(
  { type: "linkedDatabase", propSchema: props, content: "none" },
  {
    render: ({ block, editor }) => (
      <div contentEditable={false} className="my-2 w-full">
        {block.props.databaseId ? (
          <LinkedDatabaseView block={block} editor={editor} />
        ) : (
          <LinkedDatabasePicker block={block} editor={editor} />
        )}
      </div>
    ),
  },
);

export const ChartBlock = createReactBlockSpec(
  { type: "chart", propSchema: props, content: "none" },
  {
    render: ({ block, editor }) =>
      block.props.databaseId ? (
        <div contentEditable={false} className="my-2">
          <DatabaseSurface
            databaseId={block.props.databaseId}
            initialViewId={block.props.viewId || undefined}
            inline
            linked
            chartOnly
            ownerBlockId={block.id}
            readOnly={!editor.isEditable}
          />
        </div>
      ) : (
        <div
          contentEditable={false}
          className="rounded-[4px] bg-[var(--bg-hover)] px-3 py-4 text-[14px] text-[var(--text-tertiary)]"
        >
          Choose a source database for this chart
        </div>
      ),
  },
);

export const FormEmbed = createReactBlockSpec(
  {
    type: "formEmbed",
    propSchema: { ...defaultProps, token: { default: "" }, height: { default: 620 } },
    content: "none",
  },
  {
    render: ({ block }) =>
      block.props.token ? (
        <iframe
          contentEditable={false}
          src={`/f/${block.props.token}?embed=1`}
          title="Form"
          height={block.props.height}
          className="my-2 w-full rounded-[4px] border border-[var(--border)]"
        />
      ) : (
        <div
          contentEditable={false}
          className="rounded-[4px] bg-[var(--bg-hover)] px-3 py-4 text-[14px] text-[var(--text-tertiary)]"
        >
          Choose a form to embed
        </div>
      ),
  },
);
