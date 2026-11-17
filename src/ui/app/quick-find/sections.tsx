"use client";

import type { SearchHit } from "@/server/search";
import type { HomeItem } from "@/server/search/home";
import { CornerDownRight, Plus, SquareTerminal } from "@/ui/icons";
import { matchesFilters } from "../../search/filter-match";
import {
  type OperatorKey,
  type SyntaxContext,
  suggestKeys,
  suggestValues,
} from "../../search/query-syntax";
import type { SearchFilters } from "../../search/search-params";
import { matchCommands, matchRecents, titleRank } from "../quick-find-match";
import type { QuickCommand } from "./commands";
import type { Entry, PageEntry, Section } from "./list-parts";
import type { RowPage } from "./rows";

export type Listed = Pick<
  SearchHit,
  | "pageId"
  | "title"
  | "firstLine"
  | "icon"
  | "kind"
  | "teamspaceId"
  | "path"
  | "lastEditedAt"
  | "createdAt"
> & { snippet?: string };

/**
 * What quick find lists, in order, for the state it is in:
 * - `>`: the commands that match;
 * - an operator being typed (`in:gen`): its values;
 * - nothing typed, no filters: Recent (the page you just left first), Favourites, Recent
 *   searches, a few commands;
 * - filters, no words: your recent pages that pass them, then the server's matches;
 * - words: Best matches (recent pages whose titles match, then the server's title matches),
 *   matching commands, matches in page content, similar titles, then Create and See all.
 * Each page is listed once, in the first group that has it.
 */
/** Recent pages under the day they were last opened: Today, Yesterday, Past week, Earlier. */
function byDay(items: HomeItem[], now: Date): [string, HomeItem[]][] {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const day = 86_400_000;
  const groups = new Map<string, HomeItem[]>();
  for (const item of items) {
    const iso = item.visitedAt ?? item.lastEditedAt;
    const at = iso ? new Date(iso).getTime() : 0;
    const heading =
      at >= start.getTime()
        ? "Today"
        : at >= start.getTime() - day
          ? "Yesterday"
          : at >= start.getTime() - 6 * day
            ? "Past week"
            : "Earlier";
    const list = groups.get(heading) ?? [];
    list.push(item);
    groups.set(heading, list);
  }
  return [...groups];
}

export function buildSections({
  commandMode,
  cmdText,
  op,
  word,
  ctx,
  home,
  homeItems,
  hereId,
  filters,
  filterCount,
  searchText,
  savedSearches,
  hits,
  current,
  commands,
  now,
  toRow,
  createLabel,
  actions,
}: {
  commandMode: boolean;
  cmdText: string | null;
  op: { key: OperatorKey; value: string } | null;
  word: { word: string } | null;
  ctx: SyntaxContext;
  home: { recent: HomeItem[]; favorites: HomeItem[] } | null;
  homeItems: HomeItem[];
  hereId: string | null;
  filters: SearchFilters;
  filterCount: number;
  searchText: string;
  savedSearches: string[];
  hits: SearchHit[];
  /** Whether `hits` answer the current search (otherwise they are the last one's, dimmed). */
  current: boolean;
  commands: QuickCommand[];
  now: Date;
  toRow: (item: Listed) => RowPage;
  createLabel: string | undefined;
  actions: { showCommands: () => void; create: (title: string) => void; seeAll: () => void };
}): Section[] {
  const out: Section[] = [];
  const seen = new Set<string>();
  const take = (items: Listed[], query: string, local?: boolean): PageEntry[] =>
    items
      .filter((item) => !seen.has(item.pageId) && seen.add(item.pageId))
      .map((item) => ({ type: "page" as const, page: toRow(item), query, local }));

  if (commandMode) {
    const found = matchCommands(commands, cmdText ?? "");
    if (found.length)
      out.push({
        id: "commands",
        heading: "Commands",
        entries: found.map((command) => ({ type: "command", command, query: cmdText ?? "" })),
      });
    return out;
  }

  if (op) {
    const found = suggestValues(op.key, op.value, ctx);
    if (found.length)
      out.push({
        id: "suggestions",
        heading: found[0]!.group,
        entries: found.map((suggestion) => ({ type: "suggestion", suggestion })),
      });
    return out;
  }

  const filtered = homeItems.filter((item) => matchesFilters(item, filters, now));
  const commandsFound =
    filterCount === 0 && searchText ? matchCommands(commands, searchText, 3) : [];

  if (!searchText && !filterCount) {
    // Where you were, by day: the page you just left first, so ⌘K ↵ goes back to it.
    const recentItems = (home?.recent ?? []).filter((r) => r.pageId !== hereId).slice(0, 8);
    for (const [heading, items] of byDay(recentItems, now)) {
      const entries = take(items, "");
      if (entries.length) out.push({ id: `recent-${heading}`, heading, entries });
    }
    const favorites = take(
      (home?.favorites ?? []).filter((r) => r.pageId !== hereId),
      "",
    ).slice(0, 6);
    if (favorites.length) out.push({ id: "favorites", heading: "Favourites", entries: favorites });
    if (savedSearches.length)
      out.push({
        id: "saved",
        heading: "Recent searches",
        entries: savedSearches.slice(0, 3).map((text) => ({ type: "saved", text })),
      });
    out.push({
      id: "commands",
      heading: "Commands",
      entries: [
        ...commands
          .filter((c) => ["new-page", "theme", "settings"].includes(c.id))
          .map((command): Entry => ({ type: "command", command, query: "" })),
        {
          type: "action",
          id: "all-commands",
          icon: <SquareTerminal size={15} />,
          title: "All commands",
          detail: "Type >",
          run: actions.showCommands,
        },
      ],
    });
    return out;
  }

  const dim = !current;

  if (!searchText) {
    // Filters, no words: your recent pages that pass them, then everything else that does.
    if (filters.sort === "relevance") {
      const recent = take(filtered.filter((i) => i.visitedAt).slice(0, 5), "", true);
      if (recent.length) out.push({ id: "recent", heading: "Recent", entries: recent });
    }
    const rest = take(hits, "");
    if (rest.length)
      out.push({
        id: "browse",
        heading:
          filters.sort === "created"
            ? "Newest first"
            : out.length
              ? "More matches"
              : "Recently edited",
        entries: rest,
        dim,
      });
    return out;
  }

  if (filters.sort === "relevance") {
    // Recent pages whose titles match answer at once; the server's title matches join them.
    const local = take(matchRecents(filtered, searchText), searchText, true);
    const exact = hits.filter((h) => !h.similar);
    const titled = exact.filter((h) => titleRank(h.title, searchText) !== null);
    const best = [...local, ...take(titled, searchText)];
    if (best.length)
      out.push({ id: "best", heading: "Best matches", entries: best, dim: dim && !local.length });
    if (commandsFound.length)
      out.push({
        id: "commands",
        heading: "Commands",
        entries: commandsFound.map((command) => ({
          type: "command",
          command,
          query: searchText,
        })),
      });
    const content = take(exact, searchText);
    if (content.length)
      out.push({
        id: "content",
        heading: best.length ? "In page content" : "Pages",
        entries: content,
        dim,
      });
  } else {
    const exact = take(
      hits.filter((h) => !h.similar),
      searchText,
    );
    if (exact.length)
      out.push({
        id: "sorted",
        heading: filters.sort === "edited" ? "Last edited first" : "Newest first",
        entries: exact,
        dim,
      });
    if (commandsFound.length)
      out.push({
        id: "commands",
        heading: "Commands",
        entries: commandsFound.map((command) => ({
          type: "command",
          command,
          query: searchText,
        })),
      });
  }
  const similar = take(
    hits.filter((h) => h.similar),
    "",
  );
  if (similar.length) out.push({ id: "similar", heading: "Similar titles", entries: similar, dim });

  const keys = word ? suggestKeys(word.word) : [];
  if (keys.length)
    out.push({
      id: "keys",
      heading: "Filters",
      entries: keys.map((suggestion) => ({ type: "suggestion", suggestion })),
    });

  const finish: Entry[] = [
    {
      type: "action",
      id: "create",
      icon: <Plus size={15} />,
      title: `Create “${searchText}”`,
      detail: createLabel ? `in ${createLabel}` : "in Private",
      run: () => actions.create(searchText),
    },
  ];
  if (hits.length)
    finish.push({
      type: "action",
      id: "all-results",
      icon: <CornerDownRight size={15} />,
      title: "See all results",
      detail: "on the search page",
      run: actions.seeAll,
    });
  out.push({ id: "actions", entries: finish });
  return out;
}
