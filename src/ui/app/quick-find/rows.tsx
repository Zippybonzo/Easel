"use client";

import { cn } from "@/lib/cn";
import { formatCombo } from "@/lib/keyboard";
import { Command } from "cmdk";
import { useMemo } from "react";
import { Avatar } from "../../avatar";
import { MessageSquare } from "../../icons";
import { PageIcon, type PageIconValue } from "../../page-icon";
import { PageTitle } from "../../page-title";
import { Highlight, matchParts } from "../../search/highlight";
import { PageContextMenu } from "../page-actions";

export const itemClass =
  "group/row relative flex cursor-pointer items-start gap-2.5 rounded-[6px] px-2 py-2 outline-none transition-colors data-[selected=true]:bg-[var(--bg-hover)] data-[selected=true]:duration-0 [@media(pointer:coarse)]:py-3";

export const groupClass =
  "[&_[cmdk-group-heading]]:flex [&_[cmdk-group-heading]]:h-7 [&_[cmdk-group-heading]]:items-end [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[12px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-[var(--text-secondary)]";

export type RowPage = {
  id: string;
  title: string;
  /** For an untitled page with content: its first line, shown muted in place of a title. */
  firstLine?: string;
  icon: PageIconValue;
  kind: "page" | "database" | "base";
  crumb: string;
  /** Edited, compact ("3h", "Oct 4"); the full date goes in `timeTitle`. */
  time: string;
  timeTitle?: string;
  snippet?: string;
};

export function ResultRow({
  page,
  query,
  onSelect,
  onOpenChange,
}: {
  page: RowPage;
  query: string;
  onSelect: () => void;
  onOpenChange: (open: boolean) => void;
}) {
  const label = page.title || "Untitled";
  const titleMatched = useMemo(
    () => !query.trim() || matchParts(label, query).some((part) => part.match),
    [label, query],
  );
  const showSnippet = !!page.snippet && !titleMatched;
  return (
    <PageContextMenu
      page={{ id: page.id, title: page.title, icon: page.icon, kind: page.kind }}
      linksOnly
      shortcuts={{ open: "enter", newTab: "mod+enter" }}
      afterOpen={() => onOpenChange(false)}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        document.querySelector<HTMLInputElement>("[cmdk-input]")?.focus();
      }}
    >
      <Command.Item value={`page:${page.id}`} onSelect={onSelect} className={itemClass}>
        <span className="flex h-5 w-5 shrink-0 items-center justify-center">
          <PageIcon icon={page.icon} size={18} kind={page.kind} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-baseline gap-1.5">
            {page.firstLine ? (
              <PageTitle
                title=""
                firstLine={page.firstLine}
                className="min-w-0 max-w-[80%] shrink-0 truncate text-[14px] leading-[20px]"
              />
            ) : (
              <Highlight
                text={label}
                query={query}
                className={cn(
                  "min-w-0 max-w-[80%] shrink-0 truncate text-[14px] leading-[20px] text-[var(--text-primary)]",
                  !page.title && "text-[var(--text-tertiary)]",
                )}
              />
            )}
            {page.crumb ? (
              <span className="min-w-0 truncate text-[12px] text-[var(--text-tertiary)]">
                {page.crumb}
              </span>
            ) : null}
          </span>
          {showSnippet ? (
            <span
              className="block truncate text-[12px] leading-[16px] text-[var(--text-secondary)] [&_mark]:rounded-[2px] [&_mark]:bg-[var(--search-highlight)] [&_mark]:text-[var(--text-primary)]"
              // Escaped on the server; only <mark> is markup.
              dangerouslySetInnerHTML={{ __html: page.snippet! }}
            />
          ) : null}
        </span>
        {page.time ? (
          <span
            className="shrink-0 pl-2 text-[12px] leading-[20px] tabular-nums text-[var(--text-tertiary)]"
            title={page.timeTitle}
          >
            {page.time}
          </span>
        ) : null}
      </Command.Item>
    </PageContextMenu>
  );
}

export function ActionRow({
  value,
  icon,
  title,
  query,
  detail,
  shortcut,
  onSelect,
}: {
  value: string;
  icon: React.ReactNode;
  title: string;
  query?: string;
  detail?: React.ReactNode;
  shortcut?: string;
  onSelect: () => void;
}) {
  return (
    <Command.Item value={value} onSelect={onSelect} className={itemClass}>
      <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-secondary)]">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate text-[13px] leading-[20px] text-[var(--text-primary)]">
        {query ? <Highlight text={title} query={query} /> : title}
        {detail ? (
          <span className="ml-1.5 text-[12px] text-[var(--text-tertiary)]">{detail}</span>
        ) : null}
      </span>
      {shortcut ? (
        <span className="shrink-0 text-[12px] leading-[20px] text-[var(--text-tertiary)]">
          {formatCombo(shortcut)}
        </span>
      ) : null}
    </Command.Item>
  );
}

/**
 * A conversation in the Chats scope, drawn the way a page result is (same size, the match
 * marked, when it was last active at the end), so switching scope changes the rows' content,
 * not their look.
 */
export function ChatRow({
  value,
  title,
  query,
  time,
  timeTitle,
  onSelect,
}: {
  value: string;
  title: string;
  query: string;
  time: string;
  timeTitle?: string;
  onSelect: () => void;
}) {
  return (
    <Command.Item value={value} onSelect={onSelect} className={itemClass}>
      <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-tertiary)]">
        <MessageSquare size={16} />
      </span>
      <Highlight
        text={title}
        query={query}
        className="min-w-0 flex-1 truncate text-[14px] leading-[20px] text-[var(--text-primary)]"
      />
      {time ? (
        <span
          className="shrink-0 pl-2 text-[12px] leading-[20px] tabular-nums text-[var(--text-tertiary)]"
          title={timeTitle}
        >
          {time}
        </span>
      ) : null}
    </Command.Item>
  );
}

export function PersonIcon({ id, name, src }: { id: string; name: string; src?: string | null }) {
  return <Avatar name={name} src={src ?? null} userId={id} size={18} />;
}

export function Hint({ keys, children }: { keys: string[]; children: React.ReactNode }) {
  return (
    <span className="flex shrink-0 items-center gap-1 whitespace-nowrap">
      {keys.map((k) => (
        <kbd
          key={k}
          className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border border-[var(--border)] px-1 font-sans text-[10.5px] leading-none text-[var(--text-secondary)]"
        >
          {k}
        </kbd>
      ))}
      <span>{children}</span>
    </span>
  );
}
