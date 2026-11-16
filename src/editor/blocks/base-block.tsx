"use client";

import type { BaseBundle, BaseSummary } from "@/bases/types";
import type { EmbedOverrides } from "@/bases/ui/embed";
import { VIEW_META } from "@/bases/ui/meta";
import { GridSkeleton } from "@/bases/ui/skeletons";
import { apiGet } from "@/lib/fetcher";
import { Icon } from "@/ui/icon";
import { ChevronLeft, Table2 } from "@/ui/icons";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { SkeletonChain } from "@/ui/reveal";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { clearFreshBlock, isFreshBlock } from "./editor-context";

const EmbeddedBaseView = dynamic(() => import("@/bases/ui/embed").then((m) => m.EmbeddedBaseView), {
  ssr: false,
  loading: () => (
    <SkeletonChain>
      <div className="h-[420px]">
        <GridSkeleton rows={10} />
      </div>
    </SkeletonChain>
  ),
});

const row =
  "easel-hover flex min-h-[28px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]";
const rowIcon = "shrink-0 text-[var(--text-secondary)]";
const stepLabel =
  "flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-secondary)]";
const hint = "px-2 py-1.5 text-[13px] text-[var(--text-tertiary)]";

/** Pick a base, then a table, then a view. */
function BasePicker({ block, editor }: { block: any; editor: any }) {
  const [open, setOpen] = useState(() => editor.isEditable && isFreshBlock(block.id));
  const [bases, setBases] = useState<BaseSummary[] | null>(null);
  const [bundle, setBundle] = useState<BaseBundle | null>(null);
  const [tableId, setTableId] = useState<string | null>(null);
  useEffect(() => () => clearFreshBlock(block.id), [block.id]);
  useEffect(() => {
    if (!open || bases) return;
    apiGet<{ bases: BaseSummary[] }>("/api/bases")
      .then((r) => setBases(r.bases))
      .catch(() => setBases([]));
  }, [open, bases]);
  const pick = async (base: BaseSummary) =>
    setBundle(await apiGet<BaseBundle>(`/api/bases/${base.id}`).catch(() => null));
  return (
    <Popover open={open} onOpenChange={(next) => setOpen(next && editor.isEditable)}>
      <PopoverTrigger asChild>
        <button
          type="button"
          contentEditable={false}
          disabled={!editor.isEditable}
          className="easel-hover flex w-full items-center gap-2 rounded-[6px] bg-[var(--bg-hover)] px-3 py-3 text-left text-[14px] text-[var(--text-secondary)] enabled:hover:bg-[var(--bg-active)] disabled:cursor-default data-[state=open]:bg-[var(--bg-active)]"
        >
          <Table2 size={16} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
          {editor.isEditable ? "Choose a base view to show" : "No base view chosen"}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[320px] p-1"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {bundle ? (
          <>
            <button
              type="button"
              className={`${row} font-medium`}
              onClick={() => (tableId ? setTableId(null) : setBundle(null))}
            >
              <ChevronLeft size={15} aria-hidden className={rowIcon} />
              <span className="min-w-0 flex-1 truncate">
                {tableId ? bundle.tables.find((t) => t.id === tableId)?.name : bundle.base.name}
              </span>
            </button>
            <div className={stepLabel}>{tableId ? "Choose a view" : "Choose a table"}</div>
            {tableId
              ? bundle.views
                  .filter((v) => v.tableId === tableId)
                  .map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      className={row}
                      onClick={() => {
                        setOpen(false);
                        editor.updateBlock(block.id, {
                          props: { baseId: bundle.base.id, tableId, viewId: v.id },
                        });
                      }}
                    >
                      <Icon name={VIEW_META[v.type].icon} size={15} className={rowIcon} />
                      <span className="min-w-0 flex-1 truncate">{v.name}</span>
                    </button>
                  ))
              : bundle.tables.map((t) => (
                  <button key={t.id} type="button" className={row} onClick={() => setTableId(t.id)}>
                    <Table2 size={15} aria-hidden className={rowIcon} />
                    <span className="min-w-0 flex-1 truncate">{t.name}</span>
                  </button>
                ))}
          </>
        ) : bases === null ? (
          <div className={hint}>Loading bases…</div>
        ) : bases.length ? (
          <>
            <div className={stepLabel}>Choose a base</div>
            {bases.map((b) => (
              <button key={b.id} type="button" className={row} onClick={() => void pick(b)}>
                <PageIcon icon={b.pageIcon as never} kind="base" size={16} />
                <span className="min-w-0 flex-1 truncate">{b.name}</span>
              </button>
            ))}
          </>
        ) : (
          <div className={hint}>No bases yet. Create one with /base.</div>
        )}
      </PopoverContent>
    </Popover>
  );
}

const parse = (raw: string): EmbedOverrides => {
  try {
    return raw ? (JSON.parse(raw) as EmbedOverrides) : {};
  } catch {
    return {};
  }
};

/** A grid view of a base table embedded in a page, with filters of its own. */
export const LinkedBase = createReactBlockSpec(
  {
    type: "linkedBase",
    propSchema: {
      ...defaultProps,
      baseId: { default: "" },
      tableId: { default: "" },
      viewId: { default: "" },
      config: { default: "" },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => (
      <div contentEditable={false} className="my-2 w-full" data-no-marquee>
        {block.props.baseId ? (
          <EmbeddedBaseView
            baseId={block.props.baseId}
            tableId={block.props.tableId}
            viewId={block.props.viewId}
            overrides={parse(block.props.config)}
            onOverrides={
              editor.isEditable
                ? (o) =>
                    editor.updateBlock(block.id, {
                      props: { config: JSON.stringify(o).slice(0, 20_000) },
                    })
                : undefined
            }
          />
        ) : (
          <BasePicker block={block} editor={editor} />
        )}
      </div>
    ),
  },
);
