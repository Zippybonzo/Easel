"use client";

import { ApiError, apiGet } from "@/lib/fetcher";
import { useConfirm } from "@/ui/confirm";
import { ErrorNotice } from "@/ui/error-boundary";
import { ArrowUpRight, ChevronDown, Copy, Lock, RefreshCw, Unlink } from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { syncedClipboardHtml, syncedPlacesLabel, withoutIds } from "../synced";
import { useEaselEditorContext } from "./editor-context";

const ReadOnlyEditor = dynamic(() => import("../editor").then((m) => m.ReadOnlyEditor), {
  ssr: false,
  loading: () => <Skeleton className="h-6 w-full" />,
});

type SourceState =
  | { status: "loading" }
  | {
      status: "ready";
      blocks: any[];
      places: number;
      signature: string;
      version: number;
      stale: boolean;
    }
  | { status: "missing" }
  | { status: "denied" }
  | { status: "error" };

const REFETCH_GAP_MS = 2000;

function useRefetchOnFocus(load: () => void) {
  useEffect(() => {
    let last = 0;
    const refetch = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - last < REFETCH_GAP_MS) return;
      last = now;
      load();
    };
    window.addEventListener("focus", refetch);
    document.addEventListener("visibilitychange", refetch);
    return () => {
      window.removeEventListener("focus", refetch);
      document.removeEventListener("visibilitychange", refetch);
    };
  }, [load]);
}

async function copyAndSync(pageId: string, blockId: string) {
  const html = syncedClipboardHtml({ pageId, blockId }, "Synced block");
  const text = `${location.origin}/${pageId}#block-${blockId}`;
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([text], { type: "text/plain" }),
      }),
    ]);
    return;
  }
  await navigator.clipboard.writeText(text);
}

function Bar({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div contentEditable={false} className="easel-synced-bar" data-synced-bar="">
      <span className="flex items-center gap-1 whitespace-nowrap px-1.5 text-[12px] font-medium text-[var(--color-text-orange)]">
        <RefreshCw size={14} aria-hidden />
        {label}
      </span>
      {children}
    </div>
  );
}

function barButton(extra = "") {
  return `easel-hover flex h-6 items-center gap-1 whitespace-nowrap rounded-[8px] px-1.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)] ${extra}`;
}

function MoreMenu({ onUnsync }: { onUnsync: () => void }) {
  return (
    <Menu>
      <Tooltip label="More options">
        <MenuTrigger asChild>
          <button type="button" className={barButton()} aria-label="More synced block options">
            <ChevronDown size={14} aria-hidden />
          </button>
        </MenuTrigger>
      </Tooltip>
      <MenuContent align="end">
        <MenuItem icon={<Unlink size={15} />} onSelect={onUnsync}>
          Unsync
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

function SyncedOriginal({ block, editor }: { block: any; editor: any }) {
  const { pageId } = useEaselEditorContext();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [places, setPlaces] = useState(1);

  const load = useCallback(() => {
    if (!pageId) return;
    apiGet<{ places: number }>(`/api/pages/${pageId}/synced/${block.id}?count=1`)
      .then((r) => setPlaces(r.places))
      .catch(() => {});
  }, [pageId, block.id]);

  useEffect(load, [load]);
  useRefetchOnFocus(load);

  const unsync = async () => {
    if (
      places > 1 &&
      !(await confirm({
        title: "Unsync this block?",
        description:
          "The content stays here as normal blocks. Synced copies on other pages will show that the original was deleted.",
        confirmLabel: "Unsync",
      }))
    )
      return;
    const current = editor.getBlock(block.id);
    if (!current) return;
    const children = current.children?.length ? current.children : [{ type: "paragraph" }];
    editor.replaceBlocks([current.id], withoutIds(children));
  };

  return (
    <Bar label={syncedPlacesLabel(places)}>
      {pageId ? (
        <button
          type="button"
          className={barButton()}
          onClick={() =>
            copyAndSync(pageId, block.id)
              .then(() => toast("Copied. Paste anywhere to add a synced copy"))
              .catch(() => toast("Couldn’t copy the synced block", { tone: "error" }))
          }
        >
          <Copy size={14} aria-hidden />
          Copy and sync
        </button>
      ) : null}
      {editor.isEditable ? <MoreMenu onUnsync={() => void unsync()} /> : null}
    </Bar>
  );
}

function SyncedCopy({ block, editor }: { block: any; editor: any }) {
  const router = useRouter();
  const [state, setState] = useState<SourceState>({ status: "loading" });
  const lastBlocks = useRef<any[] | null>(null);
  const { sourcePageId, sourceBlockId } = block.props;

  const load = useCallback(() => {
    apiGet<{ block: any; places: number }>(`/api/pages/${sourcePageId}/synced/${sourceBlockId}`)
      .then((r) => {
        if (!r.block) return setState({ status: "missing" });
        const blocks: any[] = r.block.children ?? [];
        const signature = JSON.stringify(blocks);
        lastBlocks.current = blocks;
        setState((prev): SourceState => {
          if (prev.status === "ready" && prev.signature === signature)
            return prev.places === r.places && !prev.stale
              ? prev
              : { ...prev, places: r.places, stale: false };
          const version = prev.status === "ready" ? prev.version + 1 : 0;
          return { status: "ready", blocks, places: r.places, signature, version, stale: false };
        });
      })
      .catch((e) => {
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
          lastBlocks.current = null;
          return setState({ status: "denied" });
        }
        setState((prev): SourceState => {
          if (prev.status === "ready") return prev.stale ? prev : { ...prev, stale: true };
          return { status: "error" };
        });
      });
  }, [sourcePageId, sourceBlockId]);

  useEffect(load, [load]);
  useRefetchOnFocus(load);

  const unsync = () => {
    const current = editor.getBlock(block.id);
    if (!current) return;
    const known = state.status === "denied" ? null : lastBlocks.current;
    const blocks = known?.length ? withoutIds(known) : [{ type: "paragraph" }];
    editor.replaceBlocks([current.id], blocks);
  };

  const label = state.status === "ready" ? syncedPlacesLabel(state.places) : "Synced block";

  return (
    <div contentEditable={false} className="easel-synced-copy">
      <Bar label={label}>
        <button
          type="button"
          className={barButton()}
          onClick={() => router.push(`/${sourcePageId}#block-${sourceBlockId}`)}
        >
          <ArrowUpRight size={14} aria-hidden />
          Edit original
        </button>
        {editor.isEditable ? <MoreMenu onUnsync={unsync} /> : null}
      </Bar>
      {state.status === "loading" ? (
        <Skeleton className="h-6 w-full" />
      ) : state.status === "ready" ? (
        <>
          {state.blocks.length ? (
            <div className="easel-synced-content">
              <ReadOnlyEditor key={state.version} content={state.blocks} />
            </div>
          ) : (
            <p className="px-1 py-1 text-[14px] text-[var(--text-tertiary)]">
              This synced block is empty
            </p>
          )}
          {state.stale ? (
            <ErrorNotice
              compact
              title="Couldn’t refresh the original synced block"
              detail="Showing the last version. Check your connection and try again."
              onRetry={load}
            />
          ) : null}
        </>
      ) : state.status === "error" ? (
        <ErrorNotice
          compact
          title="Couldn’t load the original synced block"
          detail="Check your connection and try again."
          onRetry={load}
        />
      ) : (
        <p className="flex items-center gap-2 px-1 py-1 text-[14px] text-[var(--text-tertiary)]">
          <Lock size={14} aria-hidden className="shrink-0" />
          {state.status === "denied"
            ? "You don’t have access to the original of this synced block"
            : "The original synced block was deleted"}
        </p>
      )}
    </div>
  );
}

export const SyncedBlock = createReactBlockSpec(
  {
    type: "syncedBlock",
    propSchema: {
      ...defaultProps,
      sourceBlockId: { default: "" },
      sourcePageId: { default: "" },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) =>
      block.props.sourcePageId && block.props.sourceBlockId ? (
        <SyncedCopy block={block} editor={editor} />
      ) : (
        <SyncedOriginal block={block} editor={editor} />
      ),
  },
);
