"use client";

import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { ArrowDownWideNarrow, ChevronDown, Newspaper, Plus } from "@/ui/icons";
import {
  Menu,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@/ui/menu";
import { PageIcon } from "@/ui/page-icon";
import { useToast } from "@/ui/toast";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DatabaseStore } from "../../store";
import type { PropertyDTO, RowDTO } from "../../types";
import { useDatabase } from "../../ui/context";
import { LoadMore } from "../../ui/load-more";
import { RowContextMenu } from "../../ui/row-context-menu";
import { CardProperty, newRowClass, toolbarButtonClass } from "../shared";
import { relativeTime } from "./preview";

const PREVIEW_BATCH = 60;

const isEmptyValue = (value: unknown) =>
  value == null || value === "" || (Array.isArray(value) && value.length === 0);

const FEED_META = new Set(["created_time", "last_edited_time", "created_by", "last_edited_by"]);
const FEED_PROPERTY_LIMIT = 4;

export function FeedView({ store }: { store: DatabaseStore }) {
  const { database, view, rows, createRow } = store;
  const { openRow, readOnly, members, updateValue } = useDatabase();
  const { toast } = useToast();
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

  // Switching between full and compact fetches again; until those arrive, the old previews stay.
  useEffect(() => {
    generation.current += 1;
    requested.current = new Set();
  }, [full]);

  useEffect(() => {
    generation.current += 1;
    requested.current = new Set();
    setPreviews(new Map());
  }, [databaseId]);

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
    try {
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
    } catch (e) {
      toast((e as Error).message || "Couldn’t sort this feed", { tone: "error" });
    }
  };

  // A feed is read for what pages say, so a new post opens at once, ready for its title.
  const newPost = async () => {
    const created = await createRow();
    if (created) openRow(created.id);
  };

  const authorOf = (row: RowDTO) => {
    const id = time === "edited" ? (row.lastEditedBy ?? row.createdBy) : row.createdBy;
    return members.find((m) => m.id === id);
  };

  if (!rows.length && !store.hasMore && !store.loading)
    return (
      <EmptyState
        compact
        icon={<Newspaper size={16} />}
        title="Nothing in this feed yet"
        description="Pages added to this database show up here, with the start of what they say."
        action={
          !readOnly ? (
            <Button variant="outline" size="sm" onClick={() => void newPost()}>
              <Plus size={14} aria-hidden /> New post
            </Button>
          ) : undefined
        }
      />
    );

  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-3">
      <div className="flex flex-wrap items-center gap-0.5">
        <Menu>
          <MenuTrigger asChild disabled={readOnly}>
            <button
              type="button"
              className={cn(toolbarButtonClass, "disabled:cursor-default disabled:opacity-100")}
            >
              <span className="text-[var(--text-secondary)]">Time</span>
              <span className="text-[var(--text-primary)]">
                {time === "edited" ? "Last edited" : "Created"}
              </span>
              {!readOnly ? (
                <ChevronDown size={14} className="text-[var(--text-tertiary)]" aria-hidden />
              ) : null}
            </button>
          </MenuTrigger>
          <MenuContent align="start" className="w-[200px]">
            <MenuLabel>Show time</MenuLabel>
            <MenuRadioGroup
              value={time}
              onValueChange={(next) =>
                store.updateView({
                  options: { feedTime: next === "edited" ? "edited" : "created" },
                })
              }
            >
              <MenuRadioItem value="created">Created</MenuRadioItem>
              <MenuRadioItem value="edited">Last edited</MenuRadioItem>
            </MenuRadioGroup>
          </MenuContent>
        </Menu>
        <button
          type="button"
          aria-pressed={full}
          disabled={readOnly}
          onClick={() => store.updateView({ options: { showPageContent: !full } })}
          className={cn(
            toolbarButtonClass,
            full && "bg-[var(--bg-hover)] text-[var(--text-primary)]",
          )}
        >
          Show page content
        </button>
        {!hasSort && !readOnly ? (
          <button
            type="button"
            onClick={() => void sortNewest()}
            className={cn(toolbarButtonClass, "ml-auto")}
          >
            <ArrowDownWideNarrow size={14} aria-hidden /> Sort newest first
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
            {/* An article, not one big button: the cells inside carry their own buttons, and a
                button can't hold others. The title is the control; its ::after stretches over
                the card so a click anywhere opens the page, and the card draws its focus. */}
            <article
              aria-labelledby={`feed-title-${row.id}`}
              className="relative rounded-[var(--radius-md)] bg-[var(--bg-primary)] p-4 shadow-[var(--shadow-card)] outline-[var(--accent)] transition-shadow hover:shadow-[var(--shadow-card-hover)] has-[[data-card-open]:focus-visible]:outline-2 has-[[data-card-open]:focus-visible]:outline-offset-2 data-[state=open]:ring-2 data-[state=open]:ring-[var(--accent-ring)]"
            >
              <div className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                <Avatar
                  name={author?.name ?? "Unknown"}
                  src={author?.avatarUrl}
                  userId={author?.id}
                  size={22}
                />
                <span className="truncate font-medium">{author?.name ?? "Unknown"}</span>
                <span aria-hidden="true" className="text-[var(--text-tertiary)]">
                  ·
                </span>
                <time
                  dateTime={at}
                  title={new Date(at).toLocaleString("en-GB")}
                  className="shrink-0 tabular-nums"
                >
                  {relativeTime(at)}
                </time>
              </div>
              <div className="mt-2 flex items-start gap-2">
                <PageIcon icon={row.icon} size={22} fallback={false} className="mt-0.5" />
                <h3 className="min-w-0 break-words text-[20px] font-semibold leading-[1.3] tracking-[-0.01em] [text-wrap:balance]">
                  <button
                    type="button"
                    id={`feed-title-${row.id}`}
                    data-card-open
                    onClick={() => openRow(row.id)}
                    className="text-left after:absolute after:inset-0 after:rounded-[var(--radius-md)] after:content-[''] focus-visible:outline-none"
                  >
                    {row.title || "Untitled"}
                  </button>
                </h3>
              </div>
              {shown.length ? (
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                  {shown.map((property) => (
                    <CardProperty
                      key={property.id}
                      property={property}
                      row={row}
                      className="max-w-[240px]"
                      onChange={(value) => updateValue(row.id, property.id, value)}
                    />
                  ))}
                </div>
              ) : null}
              {blocks.length ? (
                // Compact clamps the whole preview to two lines, not each block to two.
                <div
                  className={cn(
                    "mt-3 text-[14px] leading-[1.5] text-[var(--text-primary)] [text-wrap:pretty]",
                    !full && "line-clamp-2 text-[var(--text-secondary)]",
                  )}
                >
                  <div className="flex flex-col gap-1.5">
                    {blocks.map((text, index) => (
                      <div key={`${row.id}:${index}`} className="break-words">
                        {text}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </article>
          </RowContextMenu>
        );
      })}

      {store.hasMore ? <LoadMore onLoad={store.loadMore} loading={store.loadingMore} /> : null}

      {!readOnly ? (
        <button type="button" className={cn(newRowClass, "h-8")} onClick={() => void newPost()}>
          <Plus size={14} aria-hidden /> New
        </button>
      ) : null}
    </div>
  );
}
