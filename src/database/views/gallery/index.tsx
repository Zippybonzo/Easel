"use client";

import { cn } from "@/lib/cn";
import { fileSrc } from "@/lib/upload";
import { Chip } from "@/ui/chip";
import { EmptyState } from "@/ui/empty-state";
import { FadeImage } from "@/ui/fade-image";
import { gradientCss } from "@/ui/gradients";
import { LayoutGrid, Plus } from "@/ui/icons";
import { PageIcon } from "@/ui/page-icon";
import { useMemo, useRef } from "react";
import type { DatabaseStore } from "../../store";
import type { PropertyDTO, RowDTO } from "../../types";
import { PropertyCell, hasCardValue } from "../../ui/cells";
import { useDatabase } from "../../ui/context";
import { LoadMore } from "../../ui/load-more";
import { RowContextMenu } from "../../ui/row-context-menu";
import { useViewSelection } from "../../ui/use-view-selection";

const HEIGHTS = { small: 120, medium: 180, large: 260 };

export function GalleryView({ store }: { store: DatabaseStore }) {
  const { database, view, rows, groups, createRow } = store;
  const { openRow, readOnly, updateValue } = useDatabase();

  const cardProps = useMemo(() => {
    if (!database || !view) return [];
    const ids = view.visibleProperties ?? [];
    return database.properties.filter((p) => ids.includes(p.id) && p.type !== "title");
  }, [database, view]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const order = useMemo(
    () => (groups ? groups.flatMap((g) => (g.rows ?? []).map((r) => r.id)) : rows.map((r) => r.id)),
    [rows, groups],
  );
  const empty = !rows.length && !groups && readOnly;
  const selection = useViewSelection({
    store,
    rootRef,
    order,
    visible: cardProps,
    ready: !empty,
  });

  if (!database || !view) return null;
  const statusGroups =
    database.properties.find((p) => p.id === view.group?.propertyId)?.type === "status";
  const coverHeight = HEIGHTS[view.options.cardSize ?? "medium"];
  const preview = view.options.cardPreview ?? "cover";

  const renderCards = (list: RowDTO[], more?: () => void, hasMore?: boolean) => (
    <>
      <div
        className="grid gap-3 sm:gap-4"
        style={{
          gridTemplateColumns:
            "repeat(auto-fill, minmax(min(var(--gallery-card-min, 240px), 100%), 1fr))",
        }}
      >
        {list.map((row) => {
          const fileId =
            preview === "cover"
              ? row.cover?.fileId
              : preview !== "none"
                ? ((row.values[preview] as string[]) ?? [])[0]
                : undefined;
          const shownProps = cardProps.filter((p) => hasCardValue(p, row.values[p.id]));
          return (
            <RowContextMenu
              key={row.id}
              rowId={row.id}
              getSelection={selection.getSelection}
              onChanged={selection.onRowsChanged}
            >
              <button
                type="button"
                data-marquee-id={row.id}
                data-selected={selection.selected.has(row.id) || undefined}
                onClick={(e) => {
                  if (!selection.pick(e, row.id)) openRow(row.id);
                }}
                className="easel-row-in flex flex-col overflow-hidden rounded-[10px] bg-[var(--bg-primary)] text-left transition-shadow hover:shadow-[var(--shadow-card-hover)] data-[state=open]:ring-2 data-[state=open]:ring-[var(--accent-ring)]"
                style={
                  selection.selected.has(row.id)
                    ? {
                        boxShadow: "0 0 0 2px var(--accent-ring), var(--shadow-card)",
                        backgroundImage: "linear-gradient(var(--accent-bg), var(--accent-bg))",
                      }
                    : { boxShadow: "var(--shadow-card)" }
                }
              >
                {preview !== "none" ? (
                  preview === "cover" && row.cover?.type === "gradient" ? (
                    <div
                      className="w-full"
                      style={{ height: coverHeight, background: gradientCss(row.cover.id) }}
                    />
                  ) : fileId ? (
                    <FadeImage
                      src={fileSrc(fileId, "medium")}
                      alt=""
                      className={cn(
                        "w-full bg-[var(--bg-hover)]",
                        view.options.fitImage ? "object-contain" : "object-cover",
                      )}
                      style={{ height: coverHeight }}
                    />
                  ) : (
                    <div
                      className="flex w-full items-center justify-center bg-[var(--bg-hover)] text-[var(--text-quaternary)]"
                      style={{ height: coverHeight }}
                    >
                      <PageIcon icon={row.icon} size={28} />
                    </div>
                  )
                ) : null}
                <div className="p-3">
                  <div className="flex items-start gap-1.5">
                    {view.options.pageIcons !== false ? (
                      <PageIcon icon={row.icon} size={16} fallback={false} />
                    ) : null}
                    <span className="min-w-0 break-words text-[14px] font-medium">
                      {row.title || "Untitled"}
                    </span>
                  </div>
                  {shownProps.length ? (
                    <div className="mt-2 flex flex-col gap-1">
                      {shownProps.map((property) => (
                        <div key={property.id} className="text-[12px] text-[var(--text-secondary)]">
                          <PropertyCell
                            property={property}
                            row={row}
                            value={row.values[property.id]}
                            readOnly
                            variant="card"
                            onChange={(value) => updateValue(row.id, property.id, value)}
                          />
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              </button>
            </RowContextMenu>
          );
        })}
        {!readOnly ? (
          <button
            type="button"
            className="easel-hover flex min-h-[120px] items-center justify-center gap-1.5 rounded-[10px] border border-dashed border-[var(--border-strong)] text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
            onClick={() => createRow()}
          >
            <Plus size={15} /> New
          </button>
        ) : null}
      </div>
      {hasMore && more ? (
        <LoadMore onLoad={more} loading={store.loadingMore} className="mt-2" />
      ) : null}
    </>
  );

  const root = (content: React.ReactNode) => (
    <div ref={rootRef} className="relative outline-none" {...selection.rootProps}>
      {selection.bar}
      {content}
    </div>
  );

  if (groups)
    return root(
      <div className="flex flex-col gap-6">
        {groups.map((group) => (
          <div key={group.key}>
            <div className="mb-2 flex items-center gap-2">
              {statusGroups ? (
                <Chip color={group.color ?? "default"} variant="status">
                  {group.label}
                </Chip>
              ) : (
                <span
                  className="rounded-[3px] px-1.5 py-0.5 text-[13px] font-medium"
                  style={{
                    background: group.color ? `var(--chip-${group.color})` : "var(--bg-hover)",
                  }}
                >
                  {group.label}
                </span>
              )}
              <span className="text-[12px] text-[var(--text-tertiary)]">{group.count}</span>
            </div>
            {renderCards(
              group.rows ?? [],
              () => store.loadMoreGroup(group.key),
              !!group.nextCursor,
            )}
          </div>
        ))}
      </div>,
    );

  if (empty) return <EmptyState compact icon={<LayoutGrid size={18} />} title="No cards yet" />;

  return root(renderCards(rows, store.loadMore, store.hasMore));
}
