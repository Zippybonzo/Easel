"use client";

import { ApiError, apiGet } from "@/lib/fetcher";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { ArrowUpRight, ChevronDown, Copy, Lock, RefreshCw, Unlink } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { syncedClipboardHtml, syncedPlacesLabel, withoutIds } from "../synced";
import { useEaselEditorContext } from "./editor-context";

const ReadOnlyEditor = dynamic(() => import("../editor").then((m) => m.ReadOnlyEditor), {
  ssr: false,
  loading: () => <Skeleton className="h-6 w-full" />,
});

type SourceState =
  | { status: "loading" }
  | { status: "ready"; blocks: any[]; places: number }
  | { status: "missing" }
  | { status: "denied" };

function useRefetchOnFocus(load: () => void) {
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", onVisible);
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
      <span className="flex items-center gap-1 px-1.5 text-[12px] font-medium text-[var(--color-text-orange)]">
        <RefreshCw size={12} />
        {label}
      </span>
      {children}
    </div>
  );
}

function barButton(extra = "") {
  return `easel-hover flex h-6 items-center gap-1 rounded-[6px] px-1.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] ${extra}`;
}

function SyncedOriginal({ block, editor }: { block: any; editor: any }) {
  const { pageId } = useEaselEditorContext();
  const { toast } = useToast();
  const [places, setPlaces] = useState(1);

  const load = useCallback(() => {
    if (!pageId) return;
    apiGet<{ places: number }>(`/api/pages/${pageId}/synced/${block.id}?count=1`)
      .then((r) => setPlaces(r.places))
      .catch(() => {});
  }, [pageId, block.id]);

  useEffect(load, [load]);
  useRefetchOnFocus(load);

  const unsync = () => {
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
              .catch(() => toast("Could not copy the synced block", { tone: "error" }))
          }
        >
          <Copy size={12} />
          Copy and sync
        </button>
      ) : null}
      {editor.isEditable ? (
        <Menu>
          <MenuTrigger asChild>
            <button type="button" className={barButton()} aria-label="More synced block options">
              <ChevronDown size={12} />
            </button>
          </MenuTrigger>
          <MenuContent align="end">
            <MenuItem icon={<Unlink size={15} />} onSelect={unsync}>
              Unsync
            </MenuItem>
          </MenuContent>
        </Menu>
      ) : null}
    </Bar>
  );
}

function SyncedCopy({ block, editor }: { block: any; editor: any }) {
  const router = useRouter();
  const [state, setState] = useState<SourceState>({ status: "loading" });
  const { sourcePageId, sourceBlockId } = block.props;

  const load = useCallback(() => {
    apiGet<{ block: any; places: number }>(`/api/pages/${sourcePageId}/synced/${sourceBlockId}`)
      .then((r) =>
        setState(
          r.block
            ? { status: "ready", blocks: r.block.children ?? [], places: r.places }
            : { status: "missing" },
        ),
      )
      .catch((e) =>
        setState(
          e instanceof ApiError && (e.status === 403 || e.status === 404)
            ? { status: "denied" }
            : { status: "missing" },
        ),
      );
  }, [sourcePageId, sourceBlockId]);

  useEffect(load, [load]);
  useRefetchOnFocus(load);

  const unsync = () => {
    const current = editor.getBlock(block.id);
    if (!current) return;
    const blocks =
      state.status === "ready" && state.blocks.length
        ? withoutIds(state.blocks)
        : [{ type: "paragraph" }];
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
          <ArrowUpRight size={12} />
          Edit original
        </button>
        {editor.isEditable ? (
          <Menu>
            <MenuTrigger asChild>
              <button type="button" className={barButton()} aria-label="More synced block options">
                <ChevronDown size={12} />
              </button>
            </MenuTrigger>
            <MenuContent align="end">
              <MenuItem icon={<Unlink size={15} />} onSelect={unsync}>
                Unsync
              </MenuItem>
            </MenuContent>
          </Menu>
        ) : null}
      </Bar>
      {state.status === "loading" ? (
        <Skeleton className="h-6 w-full" />
      ) : state.status === "ready" ? (
        state.blocks.length ? (
          <div className="easel-synced-content">
            <ReadOnlyEditor content={state.blocks} />
          </div>
        ) : (
          <p className="px-1 py-1 text-[var(--text-tertiary)]">This synced block is empty</p>
        )
      ) : (
        <p className="flex items-center gap-2 px-1 py-1 text-[14px] text-[var(--text-tertiary)]">
          <Lock size={14} />
          {state.status === "denied"
            ? "You don't have access to the original of this synced block"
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
