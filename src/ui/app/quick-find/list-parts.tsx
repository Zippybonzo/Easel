"use client";

import { Clock, CornerDownRight, Filter } from "@/ui/icons";
import { ErrorNotice } from "../../error-boundary";
import type { Suggestion } from "../../search/query-syntax";
import { OPERATOR_HELP } from "../../search/query-syntax";
import { Skeleton } from "../../skeleton";
import type { QuickCommand } from "./commands";
import { ActionRow, PersonIcon, ResultRow, type RowPage } from "./rows";

export type Member = { id: string; name: string; username?: string; avatarUrl: string | null };

export type PageEntry = { type: "page"; page: RowPage; query: string; local?: boolean };
export type Entry =
  | PageEntry
  | { type: "command"; command: QuickCommand; query: string }
  | { type: "suggestion"; suggestion: Suggestion }
  | { type: "saved"; text: string }
  | {
      type: "action";
      id: string;
      icon: React.ReactNode;
      title: string;
      detail?: string;
      run: () => void;
    };

export type Section = { id: string; heading?: string; entries: Entry[]; dim?: boolean };

export const entryValue = (entry: Entry): string => {
  switch (entry.type) {
    case "page":
      return `page:${entry.page.id}`;
    case "command":
      return `command:${entry.command.id}`;
    case "suggestion":
      return `suggestion:${entry.suggestion.id}`;
    case "saved":
      return `saved:${entry.text}`;
    case "action":
      return `action:${entry.id}`;
  }
};

export function EntryRow({
  entry,
  members,
  onSelect,
  onOpenChange,
}: {
  entry: Entry;
  members: Member[];
  onSelect: () => void;
  onOpenChange: (open: boolean) => void;
}) {
  switch (entry.type) {
    case "page":
      return (
        <ResultRow
          page={entry.page}
          query={entry.query}
          onSelect={onSelect}
          onOpenChange={onOpenChange}
        />
      );
    case "command":
      return (
        <ActionRow
          value={entryValue(entry)}
          icon={entry.command.icon}
          title={entry.command.title}
          query={entry.query}
          shortcut={entry.command.shortcut}
          onSelect={onSelect}
        />
      );
    case "suggestion": {
      const s = entry.suggestion;
      const person = s.personId ? members.find((m) => m.id === s.personId) : undefined;
      return (
        <ActionRow
          value={entryValue(entry)}
          icon={
            person ? (
              <PersonIcon id={person.id} name={person.name} src={person.avatarUrl} />
            ) : s.kind === "operator" ? (
              <Filter size={14} />
            ) : (
              <CornerDownRight size={14} />
            )
          }
          title={s.label}
          detail={
            s.kind === "operator"
              ? OPERATOR_HELP.find((o) => o.key === s.complete)?.description
              : s.id
          }
          onSelect={onSelect}
        />
      );
    }
    case "saved":
      return (
        <ActionRow
          value={entryValue(entry)}
          icon={<Clock size={14} />}
          title={entry.text}
          onSelect={onSelect}
        />
      );
    case "action":
      return (
        <ActionRow
          value={entryValue(entry)}
          icon={entry.icon}
          title={entry.title}
          detail={entry.detail}
          onSelect={onSelect}
        />
      );
  }
}

export function ListStates({
  commandMode,
  operator,
  emptyList,
  homeLoading,
  showSkeleton,
  failed,
  failedTitle,
  onRetry,
  noPages,
  searchText,
  filterCount,
  onClearFilters,
}: {
  commandMode: boolean;
  operator: { key: string; value: string } | null;
  emptyList: boolean;
  homeLoading: boolean;
  showSkeleton: boolean;
  failed: boolean;
  failedTitle: string;
  onRetry: () => void;
  noPages: boolean;
  searchText: string;
  filterCount: number;
  onClearFilters: () => void;
}) {
  if (failed)
    return (
      <div className="px-1 py-2">
        <ErrorNotice
          compact
          title={failedTitle}
          detail="Check your connection."
          onRetry={onRetry}
        />
      </div>
    );
  if (showSkeleton || homeLoading)
    return (
      <div className="flex flex-col px-1 pt-7" aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex h-9 items-center gap-2.5 px-2">
            <Skeleton className="h-[18px] w-[18px] rounded-[5px]" />
            <Skeleton className="h-3.5 flex-1" style={{ maxWidth: `${62 - i * 9}%` }} />
          </div>
        ))}
      </div>
    );
  if (commandMode && emptyList)
    return <Message>No commands match. Press Backspace to search pages instead.</Message>;
  if (operator && emptyList)
    return (
      <Message>
        Nothing matches “{operator.value}”. Keep typing, or add a space to search for it as text.
      </Message>
    );
  if (noPages && !operator)
    return (
      <div className="flex flex-col items-start gap-1 px-2 pb-1 pt-3 text-[13px] text-[var(--text-secondary)]">
        <span>
          {searchText ? `No pages match “${searchText}”` : "No pages match"}
          {filterCount ? (filterCount === 1 ? " with this filter" : " with these filters") : ""}.
        </span>
        {filterCount ? (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onClearFilters}
            className="rounded-[4px] font-medium text-[var(--accent-text)] hover:underline"
          >
            Clear filters
          </button>
        ) : null}
      </div>
    );
  return null;
}

function Message({ children }: { children: React.ReactNode }) {
  return <p className="px-2 py-3 text-[13px] text-[var(--text-secondary)]">{children}</p>;
}
