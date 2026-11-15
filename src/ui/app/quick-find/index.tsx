"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { apiGet, apiPost } from "@/lib/fetcher";
import { alt, isMac, mod } from "@/lib/keyboard";
import { workspacePath } from "@/lib/paths";
import { readStorage, writeStorage } from "@/lib/storage";
import { useIsMobile } from "@/lib/use-media-query";
import type { HomeItem } from "@/server/search/home";
import { ASK_VALUE, AskAnswer, continueInChat, looksLikeQuestion } from "@/ui/ai/agent/ask";
import { AiMark } from "@/ui/ai/mark";
import { Filter, Loader2, Search, SquareTerminal } from "@/ui/icons";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openRequestWorkspace, useTenancyStatus } from "../../onboarding/tenancy-status";
import { markOnboardingStep } from "../../onboarding/use-onboarding";
import type { PageIconValue } from "../../page-icon";
import { crumbFor } from "../../search/crumbs";
import { FilterBar, TYPE_ORDER } from "../../search/filter-bar";
import { blockHash, flashBlock } from "../../search/jump";
import { type PreviewCache, PreviewPane, type PreviewSeed } from "../../search/preview-pane";
import {
  OPERATOR_HELP,
  type Suggestion,
  type SyntaxContext,
  applyOperators,
  commandQuery,
  filterLabel,
  openOperator,
  openWord,
} from "../../search/query-syntax";
import {
  EMPTY_SEARCH,
  FILTER_KEYS,
  type FilterKey,
  SORT_LABELS,
  type SearchFilters,
  type SearchSort,
  activeFilterCount,
  clearFilter,
  isFilterSet,
  searchQueryString,
} from "../../search/search-params";
import { useToast } from "../../toast";
import { type NavIntent, announceNavigation } from "../nav-intent";
import { resolveTheme, useTheme, useWorkspace } from "../providers";
import { rememberSearch, shortTime } from "../quick-find-match";
import { openShortcutsHelp } from "../shortcuts-help";
import { buildCommands } from "./commands";
import {
  type Entry,
  EntryRow,
  ListStates,
  type Member,
  type Section,
  SyntaxHelp,
  entryValue,
} from "./list-parts";
import { Hint, type RowPage, groupClass } from "./rows";
import { type Listed, buildSections } from "./sections";
import { requestKey, useQuickSearch } from "./use-quick-search";

type Teamspace = { id: string; name: string };

/** What persists between opens: the sort order (a preference), and recent searches. Filters don't. */
const SORT_KEY = "easel-quick-find-sort";
const searchesKey = (workspaceId: string) => `easel-quick-find-searches:${workspaceId}`;
const PAGE_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

const readSort = (): SearchSort => {
  const stored = readStorage(SORT_KEY);
  return stored === "edited" || stored === "created" ? stored : "relevance";
};

const readSearches = (workspaceId: string): string[] => {
  try {
    const list = JSON.parse(readStorage(searchesKey(workspaceId)) ?? "[]");
    return Array.isArray(list) ? list.filter((s) => typeof s === "string").slice(0, 5) : [];
  } catch {
    return [];
  }
};

function useDelayedFlag(on: boolean, ms: number) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!on) {
      setShown(false);
      return;
    }
    const timer = setTimeout(() => setShown(true), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return shown;
}

export function QuickFind({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const router = useRouter();
  const { preference, setTheme } = useTheme();
  const isDarkNow = resolveTheme(preference) !== "light";
  const { workspace, user } = useWorkspace();
  const { toast } = useToast();
  const isMobile = useIsMobile();

  const ai = useAi();
  const [asking, setAsking] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [filters, setFilters] = useState<SearchFilters>(EMPTY_SEARCH);
  /** The filters in the order they were set, so Backspace takes off the latest. */
  const [stack, setStack] = useState<FilterKey[]>([]);
  const [value, setValue] = useState("");
  const [members, setMembers] = useState<Member[]>([]);
  const [teamspaces, setTeamspaces] = useState<Teamspace[]>([]);
  const [hereId, setHereId] = useState<string | null>(null);
  const [savedSearches, setSavedSearches] = useState<string[]>([]);
  const [announcement, setAnnouncement] = useState("");
  const [target, setTarget] = useState<{ pageId: string; blockId: string } | null>(null);
  const previewCache = useRef<PreviewCache>(new Map());
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Set once the person moves the highlight themselves (arrows, pointer); results arriving
  // afterwards leave it where they put it.
  const userMoved = useRef(false);
  // Enter pressed while the results were still catching up with the typing: open the top one
  // when they arrive, never the stale list.
  const openWhenReady = useRef(false);
  // A create action in flight ignores a second Enter, so one press makes one page.
  const creating = useRef(false);
  // Radix only hands focus back to a Dialog trigger, and quick find opens from a shortcut, so
  // it remembers where focus was (often the caret in a page title) and returns it there.
  const returnFocus = useRef<HTMLElement | null>(null);
  if (open && !returnFocus.current && typeof document !== "undefined")
    returnFocus.current =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null;

  const { home, homeFailed, loadHome, result, pendingKey, failedKey, search, reset } =
    useQuickSearch(open);

  useEffect(() => {
    if (!open) return;
    creating.current = false;
    openWhenReady.current = false;
    userMoved.current = false;
    markOnboardingStep("search");
    setInput("");
    setFilters({ ...EMPTY_SEARCH, sort: readSort() });
    setStack([]);
    setValue("");
    setTarget(null);
    setAnnouncement("");
    previewCache.current = new Map();
    const first = location.pathname.split("/")[1] ?? "";
    setHereId(PAGE_ID.test(first) ? first : null);
    setSavedSearches(readSearches(workspace.id));
    apiGet<{ users: Member[] }>("/api/members")
      .then((r) => setMembers((r.users ?? []).filter((m: any) => m.status !== "suspended")))
      .catch(() => {});
    apiGet<{ teamspaces: Teamspace[] }>("/api/teamspaces")
      .then((r) => setTeamspaces(r.teamspaces ?? []))
      .catch(() => {});
  }, [open, workspace.id]);

  // ——— What the input means ———

  const homeItems = useMemo(() => {
    const seen = new Set<string>();
    const out: HomeItem[] = [];
    for (const item of [...(home?.recent ?? []), ...(home?.favorites ?? [])])
      if (!seen.has(item.pageId)) {
        seen.add(item.pageId);
        out.push(item);
      }
    return out;
  }, [home]);

  const here = useMemo(() => {
    if (!hereId) return null;
    const item = homeItems.find((i) => i.pageId === hereId);
    return {
      id: hereId,
      title: item?.title ?? "this page",
      kind: item?.kind ?? "page",
    };
  }, [hereId, homeItems]);

  const ctx: SyntaxContext = useMemo(
    () => ({
      me: user.id,
      members: members.map((m) => ({ id: m.id, name: m.name, username: m.username })),
      teamspaces,
      currentPage: here ? { id: here.id, title: here.title } : null,
    }),
    [user.id, members, teamspaces, here],
  );

  const cmdText = commandQuery(input);
  const commandMode = cmdText !== null;
  const op = useMemo(() => openOperator(input), [input]);
  const word = useMemo(() => (op ? null : openWord(input)), [op, input]);
  const searchText = commandMode ? "" : (op ? input.slice(0, op.start) : input).trim();
  const filterCount = activeFilterCount(filters);
  const needsServer = !commandMode && (!!searchText || filterCount > 0);
  const key = requestKey(searchText, filters);
  const current = result?.key === key ? result : null;
  const loading = needsServer && pendingKey === key;
  const failed = needsServer && failedKey === key;
  // While a new search is on its way the last answer stays, dimmed, so the list doesn't jump.
  const stale = !current && loading && result ? result : null;
  const shown = current ?? stale;
  const counts = needsServer ? (shown?.counts ?? null) : null;

  useEffect(() => {
    if (!open) return;
    if (needsServer) search(searchText, filters);
    else reset();
    // `key` stands for searchText and filters.
  }, [open, key, needsServer]);

  // Members and teamspaces arrive after the first keystrokes: finish any operator they name.
  useEffect(() => {
    if (!input) return;
    const parsed = applyOperators(input, filters, ctx);
    if (parsed.applied.length) {
      commit(parsed.filters, parsed.applied);
      setInput(parsed.text);
    }
  }, [ctx]);

  const now = useMemo(() => new Date(), [home, shown]);

  const teamspaceNames = useMemo(
    () => new Map(teamspaces.map((t) => [t.id, t.name])),
    [teamspaces],
  );

  const toRow = useCallback(
    (item: Listed): RowPage => {
      const at = item.lastEditedAt ?? item.createdAt ?? null;
      return {
        id: item.pageId,
        title: item.title,
        firstLine: item.firstLine,
        icon: item.icon as PageIconValue,
        kind: item.kind,
        crumb: crumbFor(
          item.teamspaceId ? teamspaceNames.get(item.teamspaceId) : undefined,
          item.path,
        ),
        time: shortTime(at, now),
        timeTitle: at ? `Edited ${new Date(at).toLocaleString()}` : undefined,
        snippet: item.snippet,
      };
    },
    [teamspaceNames, now],
  );

  // ——— Changing filters ———

  const announce = (text: string) => setAnnouncement(text);

  const labelNames = useMemo(
    () => ({
      me: user.id,
      teamspace: (id: string) => teamspaceNames.get(id),
      person: (id: string) => members.find((m) => m.id === id)?.name,
      page: (id: string) =>
        id === here?.id
          ? here.title
          : (homeItems.find((i) => i.pageId === id)?.title ??
            shown?.hits.find((h) => h.pageId === id)?.title),
    }),
    [user.id, teamspaceNames, members, here, homeItems, shown],
  );

  function commit(next: SearchFilters, changed: (FilterKey | "sort" | null)[]) {
    userMoved.current = false;
    setFilters(next);
    if (next.sort !== filters.sort) writeStorage(SORT_KEY, next.sort);
    setStack((prev) => {
      if (changed.includes(null)) return [];
      let out = prev.filter((k) => isFilterSet(next, k));
      for (const k of changed)
        if (k && k !== "sort" && isFilterSet(next, k)) out = [...out.filter((x) => x !== k), k];
      return out;
    });
    const added = changed.filter(
      (k): k is FilterKey => !!k && k !== "sort" && isFilterSet(next, k),
    );
    if (changed.includes(null)) announce("Filters cleared");
    else if (added.length)
      announce(`Filter added: ${added.map((k) => filterLabel(next, k, labelNames)).join(", ")}`);
    else if (changed.includes("sort")) announce(`Sorted by ${SORT_LABELS[next.sort]}`);
    else announce("Filter removed");
  }

  const onInputChange = (raw: string) => {
    userMoved.current = false;
    openWhenReady.current = false;
    const parsed = applyOperators(raw, filters, ctx);
    if (parsed.applied.length) commit(parsed.filters, parsed.applied);
    setInput(parsed.text);
  };

  const focusInput = () => inputRef.current?.focus({ preventScroll: true });

  const acceptSuggestion = (s: Suggestion) => {
    if (s.complete) {
      const start = word?.start ?? input.length;
      setInput(input.slice(0, start) + s.complete);
    } else {
      commit(s.apply(filters), [s.filter]);
      const before = op ? input.slice(0, op.start).trimEnd() : input.trimEnd();
      setInput(before ? `${before} ` : "");
    }
    focusInput();
  };

  const removeLastFilter = () => {
    const last =
      [...stack].reverse().find((k) => isFilterSet(filters, k)) ??
      [...FILTER_KEYS].reverse().find((k) => isFilterSet(filters, k));
    if (!last) return false;
    commit(clearFilter(filters, last), [last]);
    return true;
  };

  const stepType = (by: number) => {
    const at = TYPE_ORDER.indexOf(filters.type);
    const type = TYPE_ORDER[(at + by + TYPE_ORDER.length) % TYPE_ORDER.length]!;
    commit({ ...filters, type }, ["type"]);
  };

  // ——— Going places ———

  const go = useCallback(
    (path: string) => {
      onOpenChange(false);
      router.push(path);
    },
    [onOpenChange, router],
  );

  const selectedPageId = value.startsWith("page:") ? value.slice(5) : null;
  // The heading or toggle picked in the preview belongs to the highlighted page only.
  const blockId = target && target.pageId === selectedPageId ? target.blockId : null;

  const remember = () => {
    if (!searchText) return;
    const next = rememberSearch(savedSearches, searchText);
    setSavedSearches(next);
    writeStorage(searchesKey(workspace.id), JSON.stringify(next));
  };

  const openPage = (intent: NavIntent, block: string | null = blockId) => {
    const jumpTo = block && intent.id === selectedPageId ? block : null;
    remember();
    announceNavigation(intent);
    go(`/${intent.id}${blockHash(jumpTo)}`);
    // The editor only reads the hash when it mounts, so a page that is already open needs a nudge.
    if (jumpTo && location.pathname === `/${intent.id}`) flashBlock(jumpTo);
  };

  /** Where "New page" puts it: the teamspace or page you are filtering to, else Private. */
  const createTarget = (): { parentType: string; parentId: string | null; label?: string } => {
    if (filters.teamspaceId)
      return {
        parentType: "teamspace",
        parentId: filters.teamspaceId,
        label: teamspaceNames.get(filters.teamspaceId),
      };
    if (filters.within && here?.id === filters.within && here.kind === "page")
      return { parentType: "page", parentId: here.id, label: here.title };
    return { parentType: "workspace_private", parentId: null };
  };

  const createPage = async (title = "") => {
    if (creating.current) return;
    creating.current = true;
    const where = createTarget();
    try {
      const page = await apiPost<{ id: string }>("/api/pages", {
        parentType: where.parentType,
        parentId: where.parentId,
        title,
      });
      markOnboardingStep("page");
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
      openPage({ id: page.id, title, icon: null }, null);
    } catch (e) {
      creating.current = false;
      toast((e as Error).message || "Couldn't create the page", { tone: "error" });
    }
  };

  const createDatabase = async () => {
    if (creating.current) return;
    creating.current = true;
    try {
      const created = await apiPost<{ databaseId: string }>("/api/databases", {
        parentType: "workspace_private",
        parentId: null,
        title: "Untitled",
        layout: "table",
      });
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
      openPage({ id: created.databaseId, title: "Untitled", icon: null, kind: "database" }, null);
    } catch (e) {
      creating.current = false;
      toast((e as Error).message || "Couldn't create the database", { tone: "error" });
    }
  };

  // Commands keep their identity between renders; what they run is always the latest.
  // Fetched in the background (shared with the workspace switcher); never holds up opening.
  const tenancy = useTenancyStatus(300_000);
  const adminPending = tenancy?.platformAdmin ? tenancy.pendingReview : null;
  const canRequest = !!tenancy?.enabled;
  const latest = useRef({ createPage, createDatabase });
  latest.current = { createPage, createDatabase };
  const commands = useMemo(
    () =>
      buildCommands({
        slug: workspace.slug,
        isDark: isDarkNow,
        isMobile,
        go,
        close: () => onOpenChange(false),
        setTheme,
        createPage: () => void latest.current.createPage(),
        createDatabase: () => void latest.current.createDatabase(),
        openShortcuts: () => {
          onOpenChange(false);
          openShortcutsHelp();
        },
        admin: tenancy?.platformAdmin ? { pending: adminPending } : null,
        requestWorkspace: canRequest
          ? () => {
              onOpenChange(false);
              // After the palette has closed and handed focus back, so the dialog keeps it.
              setTimeout(openRequestWorkspace, 0);
            }
          : null,
      }),
    [
      workspace.slug,
      isDarkNow,
      isMobile,
      go,
      onOpenChange,
      setTheme,
      tenancy?.platformAdmin,
      adminPending,
      canRequest,
    ],
  );

  // ——— The list ———

  const navFor = useMemo(() => {
    const map = new Map<string, NavIntent>();
    for (const item of [...homeItems, ...(shown?.hits ?? [])])
      map.set(item.pageId, {
        id: item.pageId,
        title: item.title,
        icon: item.icon,
        kind: item.kind,
      });
    return map;
  }, [homeItems, shown]);

  const sections: Section[] = useMemo(
    () =>
      buildSections({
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
        hits: shown?.hits ?? [],
        current: !!current,
        commands,
        now,
        toRow,
        createLabel: createTarget().label,
        actions: {
          showCommands: () => {
            setInput(">");
            focusInput();
          },
          create: (title) => void createPage(title),
          seeAll: () => {
            remember();
            go(
              `${workspacePath(workspace.slug, "search")}${searchQueryString({ ...filters, q: searchText })}`,
            );
          },
        },
      }),
    [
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
      shown,
      current,
      commands,
      now,
      toRow,
      here,
      teamspaceNames,
    ],
  );

  const values = useMemo(() => sections.flatMap((s) => s.entries.map(entryValue)), [sections]);
  // Ask in search: a question gets "Ask Easel Agent" as the first, highlighted row.
  const askable = ai.can("qa") && !commandMode && !op && looksLikeQuestion(searchText);
  const answering = askable && asking === searchText;
  const firstValue = askable && !answering ? ASK_VALUE : (values[0] ?? "");
  const pageCount = sections.reduce(
    (n, s) => n + s.entries.filter((e) => e.type === "page").length,
    0,
  );

  // The highlight follows the top of the list until the person moves it.
  useEffect(() => {
    if (!userMoved.current || !values.includes(value)) setValue(firstValue);
  }, [firstValue, values]);

  // Enter that waited for the results: open the top one now.
  useEffect(() => {
    if (loading || !openWhenReady.current) return;
    openWhenReady.current = false;
    if (failed) return;
    const first = listRef.current?.querySelector<HTMLElement>("[cmdk-item]");
    first?.click();
  }, [loading, failed]);

  // Results counted for screen readers once they settle.
  const status = commandMode
    ? `${values.length} ${values.length === 1 ? "command" : "commands"}`
    : op
      ? `${values.length} ${values.length === 1 ? "suggestion" : "suggestions"}`
      : needsServer && !loading && !failed
        ? pageCount
          ? `${pageCount} ${pageCount === 1 ? "result" : "results"}`
          : "No results"
        : "";

  const seed = useMemo((): PreviewSeed | null => {
    if (!selectedPageId) return null;
    for (const section of sections)
      for (const entry of section.entries)
        if (entry.type === "page" && entry.page.id === selectedPageId)
          return {
            id: entry.page.id,
            title: entry.page.title,
            icon: entry.page.icon,
            kind: entry.page.kind,
            crumb: entry.page.crumb,
          };
    return null;
  }, [selectedPageId, sections]);

  const showSkeleton = useDelayedFlag(needsServer && loading && !shown && pageCount === 0, 200);

  const runEntry = (entry: Entry) => {
    switch (entry.type) {
      case "page":
        openPage(
          navFor.get(entry.page.id) ?? {
            id: entry.page.id,
            title: entry.page.title,
            icon: entry.page.icon,
            kind: entry.page.kind,
          },
        );
        return;
      case "command":
        entry.command.run();
        return;
      case "suggestion":
        acceptSuggestion(entry.suggestion);
        return;
      case "saved":
        onInputChange(entry.text);
        focusInput();
        return;
      case "action":
        entry.run();
        return;
    }
  };

  // Tab and Backspace are handled on the field itself: the dialog's focus trap would otherwise
  // take Shift+Tab from the first field round to the last button.
  const onFieldKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Tab" && !e.altKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      e.stopPropagation();
      const selected = sections
        .flatMap((s) => s.entries)
        .find((entry) => entryValue(entry) === value);
      // Tab completes the highlighted filter suggestion, otherwise steps through the types.
      if (op || selected?.type === "suggestion") {
        if (!e.shiftKey && selected?.type === "suggestion") acceptSuggestion(selected.suggestion);
      } else stepType(e.shiftKey ? -1 : 1);
      return;
    }
    if (
      e.key === "Backspace" &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      input === "" &&
      removeLastFilter()
    ) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.nativeEvent.isComposing) return;
    const inInput = e.target === inputRef.current;
    if (
      ["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"].includes(e.key) ||
      (e.ctrlKey && ["n", "p", "j", "k"].includes(e.key))
    )
      userMoved.current = true;

    // ⌥1–⌥5 pick a type; ⌥F goes to the filters; ⌥S changes the sort.
    if (e.altKey && !e.metaKey && !e.ctrlKey) {
      const digit = /^Digit([1-5])$/.exec(e.code);
      if (digit) {
        e.preventDefault();
        commit({ ...filters, type: TYPE_ORDER[Number(digit[1]) - 1]! }, ["type"]);
        return;
      }
      if (e.code === "KeyF") {
        e.preventDefault();
        e.currentTarget.querySelector<HTMLElement>("[data-filter-row='filters'] button")?.focus();
        return;
      }
      if (e.code === "KeyS") {
        e.preventDefault();
        const sorts: SearchSort[] = ["relevance", "edited", "created"];
        const sort = sorts[(sorts.indexOf(filters.sort) + 1) % sorts.length]!;
        commit({ ...filters, sort }, ["sort"]);
        return;
      }
    }

    if (
      (isMac ? e.metaKey : e.ctrlKey) &&
      !e.altKey &&
      (e.code === "KeyK" || (isMac && e.code === "KeyP"))
    ) {
      // ⌘K again steps down the list (⌘⇧K back up), so ⌘K ⌘K ↵ goes back two pages. ⌘P
      // does the same rather than printing. (Ctrl+P elsewhere stays cmdk's "previous".)
      e.preventDefault();
      userMoved.current = true;
      if (!values.length) return;
      const at = values.indexOf(value);
      const next = values[(at + (e.shiftKey ? -1 : 1) + values.length) % values.length]!;
      setValue(next);
      listRef.current
        ?.querySelector(`[cmdk-item][data-value="${CSS.escape(next)}"]`)
        ?.scrollIntoView({ block: "nearest" });
      return;
    }

    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      import("../../context-menu").then(({ openContextMenuAt }) =>
        openContextMenuAt(
          listRef.current?.querySelector("[cmdk-item][data-selected='true']") ?? null,
        ),
      );
      return;
    }

    if (
      e.key === "ArrowRight" &&
      !e.shiftKey &&
      !e.altKey &&
      !e.metaKey &&
      !e.ctrlKey &&
      inInput &&
      inputRef.current!.selectionStart === input.length &&
      inputRef.current!.selectionEnd === input.length
    ) {
      // Into the preview: its outline first, otherwise its first toggle or heading.
      const root = e.currentTarget;
      const into =
        root.querySelector<HTMLElement>("[data-preview-outline] [tabindex='0']") ??
        root.querySelector<HTMLElement>("aside[aria-label='Preview'] [data-preview-target]") ??
        root.querySelector<HTMLElement>("aside[aria-label='Preview'] [aria-expanded]");
      if (into) {
        e.preventDefault();
        into.focus();
      }
      return;
    }

    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && selectedPageId) {
      e.preventDefault();
      remember();
      window.open(`/${selectedPageId}${blockHash(blockId)}`, "_blank", "noopener");
      onOpenChange(false);
      return;
    }

    if (e.key === "Enter" && !e.shiftKey && loading && inInput) {
      // The highlight is on something the coming results may replace: wait for them.
      const entry = sections.flatMap((s) => s.entries).find((x) => entryValue(x) === value);
      const settled =
        userMoved.current ||
        (entry?.type === "page" && entry.local) ||
        entry?.type === "command" ||
        entry?.type === "suggestion";
      if (!settled) {
        e.preventDefault();
        e.stopPropagation();
        openWhenReady.current = true;
      }
    }
  };

  const tokenHelp = OPERATOR_HELP.slice(0, 5);
  const filterContext = useMemo(
    () => ({
      me: user.id,
      people: members,
      teamspaces,
      currentPage: here ? { id: here.id, title: here.title } : null,
      pageTitle: labelNames.page,
    }),
    [user.id, members, teamspaces, here, labelNames],
  );

  // A Radix dialog: focus stays inside while it's open, the page behind is inert, Escape and a
  // click outside close it (an open menu takes the Escape first), and focus goes back to where
  // it was, e.g. the caret in the page title.
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="easel-overlay fixed inset-0 z-[70] bg-[var(--bg-overlay)]" />
        <div className="pointer-events-none fixed inset-0 z-[70] flex items-start justify-center sm:pt-[8vh]">
          <DialogPrimitive.Content
            asChild
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const back = returnFocus.current;
              returnFocus.current = null;
              if (back?.isConnected) back.focus({ preventScroll: true });
            }}
          >
            <Command
              label="Quick find"
              shouldFilter={false}
              value={value}
              onValueChange={setValue}
              loop
              className="easel-modal pointer-events-auto flex h-dvh w-full flex-col overflow-hidden bg-[var(--bg-primary)] sm:h-[min(640px,84vh)] sm:w-[min(980px,calc(100vw-32px))] sm:rounded-[14px]"
              style={{
                boxShadow: "var(--shadow-popover)",
                paddingTop: "var(--safe-top)",
                paddingBottom: "var(--safe-bottom)",
              }}
              onKeyDown={onKeyDown}
            >
              <DialogPrimitive.Title className="sr-only">Quick find</DialogPrimitive.Title>
              <p className="sr-only" role="status" aria-live="polite">
                {status}
              </p>
              <p className="sr-only" aria-live="polite">
                {announcement}
              </p>

              <div className="flex items-center gap-2.5 px-4 pb-2 pt-3">
                {commandMode ? (
                  <SquareTerminal
                    size={17}
                    className="shrink-0 text-[var(--accent-text)]"
                    aria-hidden
                  />
                ) : (
                  <Search size={17} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
                )}
                <Command.Input
                  ref={inputRef}
                  autoFocus
                  data-bare
                  value={input}
                  onValueChange={onInputChange}
                  onKeyDown={onFieldKeyDown}
                  placeholder={
                    filterCount
                      ? "Search with these filters…"
                      : isMobile
                        ? "Search pages"
                        : "Search pages, or type a command…"
                  }
                  aria-keyshortcuts="Tab Shift+Tab Alt+1 Alt+2 Alt+3 Alt+4 Alt+5 Alt+F Alt+S"
                  enterKeyHint="go"
                  className="h-8 min-w-0 flex-1 bg-transparent text-[16px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)] sm:text-[15.5px]"
                />
                <span className="flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden>
                  {loading ? (
                    <Loader2 size={14} className="easel-spin text-[var(--text-tertiary)]" />
                  ) : null}
                </span>
                <DialogPrimitive.Close className="easel-hover -mr-1 h-8 shrink-0 rounded-[8px] px-2 text-[14px] text-[var(--accent-text)] sm:hidden">
                  Cancel
                </DialogPrimitive.Close>
              </div>

              <FilterBar
                filters={filters}
                onChange={(next, changed) => {
                  commit(next, [changed]);
                }}
                context={filterContext}
                counts={counts}
                onEscape={focusInput}
                focusAfter={focusInput}
                className="gap-1.5 border-b border-[var(--border)] pb-2.5"
                rowClassName="px-3"
              />

              <div className="flex min-h-0 flex-1">
                <Command.List
                  ref={listRef}
                  aria-busy={loading}
                  className="easel-scroll min-w-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-2 pt-0.5"
                  onPointerMove={() => {
                    userMoved.current = true;
                  }}
                >
                  {askable ? (
                    answering ? (
                      <AskAnswer
                        question={searchText}
                        onNavigate={(url) => {
                          onOpenChange(false);
                          router.push(url);
                        }}
                        onContinue={() => {
                          onOpenChange(false);
                          continueInChat(searchText);
                        }}
                      />
                    ) : (
                      <Command.Group className={groupClass}>
                        <Command.Item
                          value={ASK_VALUE}
                          onSelect={() => setAsking(searchText)}
                          className="flex h-9 cursor-default items-center gap-2 rounded-[8px] px-2 text-[14px] text-[var(--text-primary)] data-[selected=true]:bg-[var(--bg-hover)]"
                        >
                          <AiMark size={16} />
                          <span className="min-w-0 truncate">
                            Ask Easel Agent:{" "}
                            <span className="text-[var(--text-secondary)]">{searchText}</span>
                          </span>
                        </Command.Item>
                      </Command.Group>
                    )
                  ) : null}
                  <ListStates
                    commandMode={commandMode}
                    operator={op ? { value: op.value, key: op.key } : null}
                    emptyList={values.length === 0}
                    homeLoading={!needsServer && !commandMode && !op && home === null}
                    showSkeleton={showSkeleton}
                    failed={failed || (!needsServer && !commandMode && !op && homeFailed)}
                    failedTitle={needsServer ? "Search failed" : "Couldn’t load your recent pages"}
                    onRetry={() =>
                      needsServer ? search(searchText, filters, { immediate: true }) : loadHome()
                    }
                    noPages={needsServer && !loading && !failed && pageCount === 0}
                    searchText={searchText}
                    filterCount={filterCount}
                    onClearFilters={() => commit({ ...EMPTY_SEARCH, sort: filters.sort }, [null])}
                  />

                  {sections.map((section) => (
                    <Command.Group
                      key={section.id}
                      heading={section.heading}
                      className={cn(
                        groupClass,
                        "transition-opacity duration-[var(--dur-hover)] ease-[var(--ease-out)]",
                        section.id === "actions" &&
                          values.length > section.entries.length &&
                          "mt-1.5 border-t border-[var(--border)] pt-1.5",
                        section.dim && loading && "opacity-55",
                      )}
                    >
                      {section.entries.map((entry) => (
                        <EntryRow
                          key={entryValue(entry)}
                          entry={entry}
                          members={members}
                          onSelect={() => runEntry(entry)}
                          onOpenChange={onOpenChange}
                        />
                      ))}
                    </Command.Group>
                  ))}

                  {!needsServer && !commandMode && !op ? (
                    <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-[var(--border)] px-2 pb-1 pt-2.5 text-[12px] text-[var(--text-tertiary)] [@media(pointer:coarse)]:hidden">
                      <Filter size={12} aria-hidden className="mr-0.5" />
                      <span>Filter as you type:</span>
                      {tokenHelp.map((op) => (
                        <button
                          key={op.key}
                          type="button"
                          title={op.description}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setInput(
                              input && !input.endsWith(" ")
                                ? `${input} ${op.key}`
                                : `${input}${op.key}`,
                            );
                            focusInput();
                          }}
                          className="easel-hover rounded-[4px] bg-[var(--bg-hover)] px-1 py-px font-mono text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          {op.key}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </Command.List>

                {isMobile ? null : !seed ? (
                  <SyntaxHelp altKey={alt()} className="hidden md:flex" />
                ) : (
                  <PreviewPane
                    className="hidden md:flex"
                    seed={seed}
                    cache={previewCache.current}
                    teamspaces={teamspaceNames}
                    blockId={blockId}
                    onBlockChange={(pageId, block) =>
                      setTarget(block ? { pageId, blockId: block } : null)
                    }
                    onOpen={(page, block) => openPage(page, block)}
                    onCopyLink={(id, block) => {
                      navigator.clipboard.writeText(`${location.origin}/${id}${blockHash(block)}`);
                      toast("Link copied");
                    }}
                  />
                )}
              </div>

              <div className="flex h-9 shrink-0 items-center justify-between gap-4 overflow-hidden border-t border-[var(--border)] px-3 text-[11.5px] text-[var(--text-secondary)] [@media(pointer:coarse)]:hidden">
                <span className="flex min-w-0 items-center gap-3.5">
                  {op ? (
                    <>
                      <Hint keys={["↵"]}>Add filter</Hint>
                      <Hint keys={["Tab"]}>Complete</Hint>
                    </>
                  ) : commandMode ? (
                    <Hint keys={["↵"]}>Run</Hint>
                  ) : (
                    <>
                      <Hint keys={["↑", "↓"]}>Move</Hint>
                      <Hint keys={["↵"]}>Open</Hint>
                      <Hint keys={[mod(), "↵"]}>New tab</Hint>
                      <span className="hidden md:flex">
                        <Hint keys={["→"]}>Preview</Hint>
                      </span>
                    </>
                  )}
                </span>
                <span className="flex min-w-0 items-center gap-3.5">
                  {!op && !commandMode ? (
                    <>
                      {filterCount && !input ? <Hint keys={["⌫"]}>Remove filter</Hint> : null}
                      <Hint keys={["Tab"]}>Type</Hint>
                      <span className="hidden lg:flex">
                        <Hint keys={[alt(), "F"]}>Filters</Hint>
                      </span>
                      {!input ? <Hint keys={[">"]}>Commands</Hint> : null}
                    </>
                  ) : null}
                  <Hint keys={["esc"]}>Close</Hint>
                </span>
              </div>
            </Command>
          </DialogPrimitive.Content>
        </div>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
