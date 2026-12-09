"use client";

import { cn } from "@/lib/cn";
import { fileSrc } from "@/lib/upload";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { ErrorNotice } from "@/ui/error-boundary";
import { FadeImage } from "@/ui/fade-image";
import { gradientCss } from "@/ui/gradients";
import { LayoutGrid, Plus, Search } from "@/ui/icons";
import { PageIcon } from "@/ui/page-icon";
import { useCallback, useMemo, useRef, useState } from "react";
import { activeFilter } from "../../filters";
import type { DatabaseStore } from "../../store";
import type { PropertyDTO, RowDTO } from "../../types";
import { hasCardValue } from "../../ui/cells";
import { useDatabase } from "../../ui/context";
import { LoadMore } from "../../ui/load-more";
import { RowContextMenu } from "../../ui/row-context-menu";
import { useViewSelection } from "../../ui/use-view-selection";
import {
  CardProperty,
  GroupCount,
  GroupLabel,
  NewTitle,
  groupValues,
  newRowClass,
  rowTitle,
} from "../shared";

const HEIGHTS = { small: 120, medium: 180, large: 260 };

/** Whether a filter or a search is narrowing the view (local edits win over the saved filter). */
function isFiltered(store: DatabaseStore): boolean {
  return (
    !!activeFilter(store.localState.filter ?? store.view?.filter) ||
    !!(store.localState.search ?? "").trim()
  );
}

// The first file of a files property's value, if it holds any.
const firstFile = (value: unknown): string | undefined =>
  Array.isArray(value) ? (value[0] as string | undefined) : undefined;

export function GalleryView({ store }: { store: DatabaseStore }) {
  const { database, view, rows, groups, createRow } = store;
  const { openRow, readOnly, updateValue } = useDatabase();

  const cardProps = useMemo(() => {
    if (!database || !view) return [];
    const ids = view.visibleProperties ?? [];
    return database.properties.filter((p) => ids.includes(p.id) && p.type !== "title");
  }, [database, view]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  // The card waiting for its name after “New”, typed in place.
  const [naming, setNaming] = useState<string | null>(null);
  const endNaming = useCallback(() => setNaming(null), []);
  const order = useMemo(
    () => (groups ? groups.flatMap((g) => (g.rows ?? []).map((r) => r.id)) : rows.map((r) => r.id)),
    [rows, groups],
  );
  const empty = !rows.length && !groups && !store.loading;
  const selection = useViewSelection({
    store,
    rootRef,
    order,
    visible: cardProps,
    ready: !empty,
  });

  if (!database || !view) return null;
  const groupProperty = database.properties.find((p) => p.id === view.group?.propertyId);
  const statusGroups = groupProperty?.type === "status";
  const coverHeight = HEIGHTS[view.options.cardSize ?? "medium"];
  const preview = view.options.cardPreview ?? "cover";

  const renderCards = (list: RowDTO[], more?: () => void, hasMore?: boolean, groupKey?: string) => (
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
                ? firstFile(row.values[preview])
                : undefined;
          const shownProps = cardProps.filter((p) => hasCardValue(p, row.values[p.id]));
          const title = rowTitle(row, database.titlePropertyId);
          return (
            <RowContextMenu
              key={row.id}
              rowId={row.id}
              getSelection={selection.getSelection}
              onChanged={selection.onRowsChanged}
            >
              {/* A button in all but name: the properties inside it draw their own (inert) buttons. */}
              <div
                role="button"
                tabIndex={0}
                data-marquee-id={row.id}
                data-selected={selection.selected.has(row.id) || undefined}
                onClick={(e) => {
                  if (!selection.pick(e, row.id)) openRow(row.id);
                }}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
                  e.preventDefault();
                  openRow(row.id);
                }}
                // The shadow is a class, not an inline style, so hover and the rings can add to it.
                className="easel-row-in flex cursor-pointer flex-col overflow-hidden rounded-[var(--radius-md)] bg-[var(--bg-primary)] text-left shadow-[var(--shadow-card)] transition-shadow hover:shadow-[var(--shadow-card-hover)] data-[selected]:ring-2 data-[state=open]:ring-2 data-[selected]:ring-[var(--accent-ring)] data-[state=open]:ring-[var(--accent-ring)] has-[input:focus]:shadow-[var(--shadow-focus)]"
                style={
                  selection.selected.has(row.id)
                    ? { backgroundImage: "linear-gradient(var(--accent-bg), var(--accent-bg))" }
                    : undefined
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
                      loading="lazy"
                      decoding="async"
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
                <div className="w-full px-2.5 py-2">
                  <div className="flex items-start gap-1.5">
                    {view.options.pageIcons !== false ? (
                      <PageIcon icon={row.icon} size={16} fallback={false} className="mt-0.5" />
                    ) : null}
                    {naming === row.id ? (
                      <NewTitle
                        rowId={row.id}
                        onDone={endNaming}
                        className="text-[14px] leading-[20px]"
                      />
                    ) : (
                      <span
                        className={cn(
                          "min-w-0 flex-1 break-words text-[14px] font-medium leading-[20px]",
                          !title && "text-[var(--text-tertiary)]",
                        )}
                      >
                        {title || "Untitled"}
                      </span>
                    )}
                  </div>
                  {shownProps.length ? (
                    <div className="mt-1.5 flex flex-col gap-1">
                      {shownProps.map((property) => (
                        <CardProperty
                          key={property.id}
                          property={property}
                          row={row}
                          onChange={(value) => updateValue(row.id, property.id, value)}
                        />
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            </RowContextMenu>
          );
        })}
        {!readOnly ? (
          <button
            type="button"
            className={cn(
              newRowClass,
              "min-h-[120px] justify-center rounded-[var(--radius-md)] border border-dashed border-[var(--border-strong)]",
            )}
            onClick={async () => {
              // “New” under a group adds to that group.
              const row = await createRow(
                groupKey === undefined ? {} : groupValues(groupProperty, groupKey),
              );
              if (row) setNaming(row.id);
            }}
          >
            <Plus size={14} aria-hidden /> New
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
            <div className="mb-2 flex h-6 items-center gap-1.5">
              <GroupLabel label={group.label} color={group.color} status={statusGroups} />
              <GroupCount count={group.count} />
            </div>
            {renderCards(
              group.rows ?? [],
              () => store.loadMoreGroup(group.key),
              !!group.nextCursor,
              group.key,
            )}
          </div>
        ))}
      </div>,
    );

  if (empty) {
    if (store.queryError)
      return (
        <div className="px-4 py-6">
          <ErrorNotice
            title="This view couldn’t be loaded"
            detail={store.queryError}
            onRetry={() => void store.retry()}
          />
        </div>
      );
    // Filters or a search emptied it: the page-making pitch would be wrong here.
    if (isFiltered(store))
      return (
        <EmptyState
          compact
          icon={<Search size={16} />}
          title="No matches"
          description="No pages match this view’s filters or search."
        />
      );
    return (
      <EmptyState
        compact
        icon={<LayoutGrid size={16} />}
        title="No cards yet"
        description="Pages added to this database show up here as cards."
        action={
          !readOnly ? (
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                const row = await createRow();
                if (row) setNaming(row.id);
              }}
            >
              <Plus size={14} aria-hidden /> New page
            </Button>
          ) : undefined
        }
      />
    );
  }

  return root(renderCards(rows, store.loadMore, store.hasMore));
}
