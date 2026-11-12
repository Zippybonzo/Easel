"use client";

import { cn } from "@/lib/cn";
import { relativeTime } from "@/lib/time";
import type { VersionAuthor } from "@/server/db/queries/versions";
import { Avatar } from "@/ui/avatar";
import { Clock } from "@/ui/icons";
import { useEffect, useMemo, useRef } from "react";
import { CURRENT } from "./api";
import { groupByDay, reasonLabel, timeLabel } from "./format";

export type ListEntry = {
  id: string;
  createdAt: string;
  reason: string;
  author: VersionAuthor | null;
};

const rowClass =
  "easel-hover flex w-full items-center gap-2.5 rounded-[8px] px-2 py-[7px] text-left hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] data-[selected=true]:bg-[var(--bg-active)]";

function secondary(entry: ListEntry): string {
  const reason = reasonLabel(entry.reason);
  const name = entry.author?.name ?? "Unknown";
  return reason ? `${name} · ${reason}` : name;
}

function Row({
  id,
  selected,
  variant,
  onSelect,
  onPreview,
  selectedRef,
  avatar,
  primary,
  secondaryText,
  aside,
}: {
  id: string;
  selected: boolean;
  variant: "panel" | "modal";
  onSelect: (id: string) => void;
  onPreview?: (id: string) => void;
  selectedRef: React.RefObject<HTMLButtonElement | null>;
  avatar: React.ReactNode;
  primary: string;
  secondaryText: string;
  aside?: string;
}) {
  const modal = variant === "modal";
  return (
    <button
      ref={selected ? selectedRef : undefined}
      type="button"
      role={modal ? "option" : undefined}
      aria-selected={modal ? selected : undefined}
      data-selected={selected}
      data-version-id={id}
      tabIndex={modal ? (selected ? 0 : -1) : undefined}
      onClick={() => onSelect(id)}
      onPointerEnter={() => onPreview?.(id)}
      onFocus={() => onPreview?.(id)}
      className={rowClass}
    >
      {avatar}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium leading-[18px] text-[var(--text-primary)]">
          {primary}
        </span>
        <span className="block truncate text-[12px] leading-[16px] text-[var(--text-secondary)]">
          {secondaryText}
        </span>
      </span>
      {aside ? (
        <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-tertiary)]">
          {aside}
        </span>
      ) : null}
    </button>
  );
}

export function VersionList({
  entries,
  current,
  selectedId,
  onSelect,
  onPreview,
  variant,
}: {
  entries: ListEntry[];
  /** Show the live page as the first row; `lastEditedAt` labels it when known. */
  current?: { lastEditedAt: string | null } | null;
  selectedId?: string | null;
  onSelect: (id: string) => void;
  onPreview?: (id: string) => void;
  variant: "panel" | "modal";
}) {
  const groups = useMemo(() => groupByDay(entries), [entries]);
  const selectedRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  return (
    <div
      className="flex flex-col"
      role={variant === "modal" ? "listbox" : undefined}
      aria-label="Versions"
    >
      {current ? (
        <div className="pb-1.5 pt-2">
          <Row
            id={CURRENT}
            selected={selectedId === CURRENT}
            variant={variant}
            onSelect={onSelect}
            selectedRef={selectedRef}
            avatar={
              <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-[var(--accent-bg)] text-[var(--accent)]">
                <Clock size={14} aria-hidden />
              </span>
            }
            primary="Current version"
            secondaryText={
              current.lastEditedAt
                ? `Last edited ${relativeTime(current.lastEditedAt)}`
                : "Live page"
            }
          />
        </div>
      ) : null}
      {groups.map((group) => (
        <div key={group.key} className="pb-1.5" role={variant === "modal" ? "group" : undefined}>
          <div className="sticky top-0 z-[1] bg-[var(--bg-primary)] px-2 pb-1 pt-2.5 text-[12px] font-medium text-[var(--text-tertiary)]">
            {group.label}
          </div>
          {group.items.map((entry) => (
            <Row
              key={entry.id}
              id={entry.id}
              selected={entry.id === selectedId}
              variant={variant}
              onSelect={onSelect}
              onPreview={onPreview}
              selectedRef={selectedRef}
              avatar={
                <Avatar
                  name={entry.author?.name ?? "Unknown"}
                  src={entry.author?.avatarUrl}
                  userId={entry.author?.id ?? "system"}
                  size={22}
                />
              }
              primary={timeLabel(entry.createdAt)}
              secondaryText={secondary(entry)}
              aside={variant === "panel" ? relativeTime(entry.createdAt) : undefined}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
