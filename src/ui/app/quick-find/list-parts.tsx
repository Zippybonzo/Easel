"use client";

import { Clock, CornerDownRight, Filter } from "@/ui/icons";
import { ErrorNotice } from "../../error-boundary";
import type { Suggestion } from "../../search/query-syntax";
import { OPERATOR_HELP } from "../../search/query-syntax";
import { Skeleton } from "../../skeleton";
import type { QuickCommand } from "./commands";
import { ActionRow, ChatRow, PersonIcon, ResultRow, type RowPage } from "./rows";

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
    }
  | {
      /** A conversation in the Chats scope. */
      type: "chat";
      id: string;
      title: string;
      query: string;
      /** Compact, as page rows give theirs ("5m", "Nov 4"); the full date goes in `timeTitle`. */
      time: string;
      timeTitle?: string;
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
    case "chat":
      return `chat:${entry.id}`;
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
          detail={entry.command.badge}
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
    case "chat":
      return (
        <ChatRow
          value={entryValue(entry)}
          title={entry.title}
          query={entry.query}
          time={entry.time}
          timeTitle={entry.timeTitle}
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
            <Skeleton className="h-[18px] w-[18px] rounded-[4px]" />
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
      <div className="easel-fade flex flex-col items-start gap-1 px-2 pb-1 pt-3 text-[13px] text-[var(--text-secondary)]">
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
  return (
    <p className="easel-fade px-2 py-3 text-[13px] text-[var(--text-secondary)]">{children}</p>
  );
}

/**
 * Fills the preview side while nothing previewable is highlighted (a filter suggestion, a
 * command, no results): how to filter and move without the mouse.
 */
export function SyntaxHelp({ altKey, className }: { altKey: string; className?: string }) {
  const a = altKey.length > 1 ? `${altKey}+` : altKey;
  const keys: [string[], string][] = [
    [["Tab", "⇧Tab"], "Next or previous type"],
    [[`${a}1–5`], "All, pages, rows, databases, bases"],
    [[`${a}F`], "Go to the filters"],
    [[`${a}S`], "Change the sort"],
    [["⌫"], "Remove the last filter"],
    [[">"], "Commands"],
  ];
  return (
    <aside
      aria-label="Search tips"
      className={`w-[320px] shrink-0 flex-col gap-5 overflow-y-auto border-l border-[var(--border)] px-5 py-5 text-[13px] text-[var(--text-secondary)] lg:w-[420px] ${className ?? ""}`}
    >
      <section>
        <h3 className="mb-2 text-[12px] font-medium text-[var(--text-primary)]">
          Filter as you type
        </h3>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
          {OPERATOR_HELP.map((op) => (
            <div key={op.key} className="contents">
              <dt className="font-mono text-[12px] text-[var(--text-primary)]">{op.example}</dt>
              <dd>{op.description}</dd>
            </div>
          ))}
          <div className="contents">
            <dt className="font-mono text-[12px] text-[var(--text-primary)]">@ada</dt>
            <dd>Created by Ada</dd>
          </div>
        </dl>
        <p className="mt-2 text-[12px] text-[var(--text-tertiary)]">
          A filter is added when you type a space after it, or pick a suggestion.
        </p>
      </section>
      <section>
        <h3 className="mb-2 text-[12px] font-medium text-[var(--text-primary)]">Keys</h3>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5">
          {keys.map(([combo, label]) => (
            <div key={label} className="contents">
              <dt className="flex gap-1">
                {combo.map((k) => (
                  <kbd
                    key={k}
                    className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border border-[var(--border)] px-1 font-sans text-[10.5px] leading-none text-[var(--text-secondary)]"
                  >
                    {k}
                  </kbd>
                ))}
              </dt>
              <dd>{label}</dd>
            </div>
          ))}
        </dl>
      </section>
    </aside>
  );
}
