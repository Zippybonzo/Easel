"use client";

import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import { Avatar } from "@/ui/avatar";
import { EmptyState } from "@/ui/empty-state";
import { ArrowDownWideNarrow, ChevronDown, Newspaper, Plus } from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/ui/menu";
import { PageIcon } from "@/ui/page-icon";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DatabaseStore } from "../../store";
import type { PropertyDTO, RowDTO } from "../../types";
import { PropertyCell } from "../../ui/cells";
import { useDatabase } from "../../ui/context";
import { LoadMore } from "../../ui/load-more";
import { RowContextMenu } from "../../ui/row-context-menu";
import { relativeTime } from "./preview";

const PREVIEW_BATCH = 60;

const isEmptyValue = (value: unknown) =>
  value == null || value === "" || (Array.isArray(value) && value.length === 0);

const FEED_META = new Set(["created_time", "last_edited_time", "created_by", "last_edited_by"]);
const FEED_PROPERTY_LIMIT = 4;

export function FeedView({ store }: { store: DatabaseStore }) {
  const { database, view, rows, createRow } = store;
  const { openRow, readOnly, members, updateValue } = useDatabase();
  const [previews, setPreviews] = useState<Map<string, string[]>>(new Map());
  const requested = useRef(new Set<string>());
  const generation = useRef(0);

  const time = view?.options.feedTime === "edited" ? "edited" : "created";
  const full = !!view?.options.showPageContent;
  const databaseId = database?.pageId;

  const cardProps = useMemo(() => {
    if (!database || !view) return [];
    const ids = view.visibleProperties ?? [];
    return database.properties.filter((p) => ids.includes(p.id) && p.type !== "title");
  }, [database, view]);

  useEffect(() => {
    generation.current += 1;
    requested.current = new Set();
    setPreviews(new Map());
  }, [full, databaseId]);

  const rowKey = rows.map((r) => r.id).join(",");
  useEffect(() => {
    if (!databaseId) return;
    const missing = rows.map((r) => r.id).filter((id) => !requested.current.has(id));
    if (!missing.length) return;
    const current = generation.current;
    for (let i = 0; i < missing.length; i += PREVIEW_BATCH) {
      const batch = missing.slice(i, i + PREVIEW_BATCH);
      for (const id of batch) requested.current.add(id);
      apiPost<{ previews: Record<string, string[]> }>(`/api/databases/${databaseId}/previews`, {
        pageIds: batch,
        full,
      })
        .then((res) => {
          if (current !== generation.current) return;
          setPreviews((prev) => {
            const next = new Map(prev);
            for (const [id, blocks] of Object.entries(res.previews)) next.set(id, blocks);
            return next;
          });
        })
        .catch(() => {
          if (current !== generation.current) return;
          for (const id of batch) requested.current.delete(id);
        });
    }
  }, [rowKey, full, databaseId]);

  if (!database || !view) return null;

  const timeType = time === "edited" ? "last_edited_time" : "created_time";
  const hasSort = view.sorts.length > 0;

  const sortNewest = async () => {
    let property = database.properties.find((p) => p.type === timeType);
    if (!property) {
      const res = await apiPost<{ property: PropertyDTO }>(
        `/api/databases/${database.pageId}/properties`,
        { name: time === "edited" ? "Last edited time" : "Created time", type: timeType },
      );
      property = res.property;
    }
    await store.updateView({ sorts: [{ property: property.id, direction: "desc" }] });
    await store.refresh();
  };

  const authorOf = (row: RowDTO) => {
    const id = time === "edited" ? (row.lastEditedBy ?? row.createdBy) : row.createdBy;
    return members.find((m) => m.id === id);
  };

  if (!rows.length && !store.hasMore && !store.loading)
    return (
      <EmptyState
        compact
        icon={<Newspaper size={18} />}
        title="Nothing in this feed yet"
        action={
          !readOnly ? (
            <button
              type="button"
              onClick={() => createRow()}
              className="easel-hover flex h-7 items-center gap-1.5 rounded-[8px] bg-[var(--bg-hover)] px-2.5 text-[13px] hover:bg-[var(--bg-active)]"
            >
              <Plus size={14} /> New
            </button>
          ) : undefined
        }
      />
    );

  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1 text-[13px] text-[var(--text-secondary)]">
        <Menu>
          <MenuTrigger asChild disabled={readOnly}>
            <button
              type="button"
              className="easel-hover flex h-7 items-center gap-1.5 rounded-[8px] px-2 hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-60"
            >
              <span className="text-[var(--text-tertiary)]">Time</span>
              <span className="text-[var(--text-primary)]">
                {time === "edited" ? "Last edited" : "Created"}
              </span>
              {!readOnly ? <ChevronDown size={12} className="text-[var(--text-tertiary)]" /> : null}
            </button>
          </MenuTrigger>
          <MenuContent align="start" className="w-[200px]">
            <MenuLabel>Show time</MenuLabel>
            <MenuItem onSelect={() => store.updateView({ options: { feedTime: "created" } })}>
              Created{time === "created" ? " ✓" : ""}
            </MenuItem>
            <MenuItem onSelect={() => store.updateView({ options: { feedTime: "edited" } })}>
              Last edited{time === "edited" ? " ✓" : ""}
            </MenuItem>
          </MenuContent>
        </Menu>
        <button
          type="button"
          aria-pressed={full}
          disabled={readOnly}
          onClick={() => store.updateView({ options: { showPageContent: !full } })}
          className={cn(
            "easel-hover flex h-7 items-center gap-1.5 rounded-[8px] px-2 hover:bg-[var(--bg-hover)] disabled:cursor-default disabled:opacity-60",
            full && "bg-[var(--bg-hover)]",
          )}
        >
          Show page content
        </button>
        {!hasSort && !readOnly ? (
          <button
            type="button"
            onClick={() => void sortNewest()}
            className="easel-hover ml-auto flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
          >
            <ArrowDownWideNarrow size={14} /> Sort newest first
          </button>
        ) : null}
      </div>

      {rows.map((row) => {
        const author = authorOf(row);
        const at = time === "edited" ? (row.lastEditedAt ?? row.createdAt) : row.createdAt;
        const shown = cardProps
          .filter((p) => !FEED_META.has(p.type) && !isEmptyValue(row.values[p.id]))
          .slice(0, FEED_PROPERTY_LIMIT);
        const blocks = previews.get(row.id) ?? [];
        return (
          <RowContextMenu key={row.id} rowId={row.id}>
            <button
              type="button"
              onClick={() => openRow(row.id)}
              className="block w-full rounded-[10px] bg-[var(--bg-primary)] p-4 text-left outline-none transition-shadow duration-[var(--dur-fade)] hover:shadow-[var(--shadow-card-hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] data-[state=open]:ring-2 data-[state=open]:ring-[var(--accent-ring)]"
              style={{ boxShadow: "var(--shadow-card)" }}
            >
              <div className="flex items-center gap-2 text-[13px] text-[var(--text-tertiary)]">
                <Avatar
                  name={author?.name ?? "Unknown"}
                  src={author?.avatarUrl}
                  userId={author?.id}
                  size={22}
                />
                <span className="truncate text-[var(--text-secondary)]">
                  {author?.name ?? "Unknown"}
                </span>
                <span aria-hidden="true">·</span>
                <time dateTime={at} title={new Date(at).toLocaleString("en-GB")}>
                  {relativeTime(at)}
                </time>
              </div>
              <div className="mt-2 flex items-start gap-2">
                <PageIcon icon={row.icon} size={22} fallback={false} className="mt-0.5" />
                <div className="min-w-0 break-words text-[20px] font-semibold leading-[1.3]">
                  {row.title || "Untitled"}
                </div>
              </div>
              {shown.length ? (
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--text-secondary)]">
                  {shown.map((property) => (
                    <span key={property.id} className="max-w-[240px]">
                      <PropertyCell
                        property={property}
                        row={row}
                        value={row.values[property.id]}
                        readOnly
                        variant="card"
                        onChange={(value) => updateValue(row.id, property.id, value)}
                      />
                    </span>
                  ))}
                </div>
              ) : null}
              {blocks.length ? (
                <div className="mt-3 flex flex-col gap-1.5 text-[14px] leading-[1.5] text-[var(--text-primary)]">
                  {blocks.map((text, index) => (
                    <div
                      key={`${row.id}:${index}`}
                      className={cn(
                        "break-words",
                        !full && "line-clamp-2 text-[var(--text-secondary)]",
                      )}
                    >
                      {text}
                    </div>
                  ))}
                </div>
              ) : null}
            </button>
          </RowContextMenu>
        );
      })}

      {store.hasMore ? <LoadMore onLoad={store.loadMore} loading={store.loadingMore} /> : null}

      {!readOnly ? (
        <button
          type="button"
          className="easel-hover flex h-9 items-center gap-1.5 rounded-[8px] px-2 text-[14px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
          onClick={() => createRow()}
        >
          <Plus size={15} /> New
        </button>
      ) : null}
    </div>
  );
}
