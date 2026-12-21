"use client";

import { useAi } from "@/ai/context";
import { openAgent } from "@/ai/open";
import { roomLabel } from "@/lib/chat/format";
import { EaselAgentFace } from "@/ui/ai/agent-avatar";
import { useAgentUnread } from "@/ui/ai/agent/panel-state";
import { SidebarAgentRows } from "@/ui/ai/agent/sidebar-agents";
import { CountPill, RoomIcon } from "@/ui/chat/bits";
import { openChatDialog } from "@/ui/chat/dialog-host";
import { sortRooms, useOptionalChat } from "@/ui/chat/store";
import { useMailUnread } from "@/ui/mail/unread";
import { QuickStatus } from "@/ui/profile/quick-status";

import { SidebarViewItem } from "@/database/ui/sidebar-view-item";
import { cn } from "@/lib/cn";
import { apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { newId } from "@/lib/ids";
import { INBOX_PANEL_ID } from "@/lib/inbox";
import { formatCombo } from "@/lib/keyboard";
import type { MenuInput } from "@/lib/menu-entries";
import { pageTitleText } from "@/lib/page-title";
import { isWorkspaceHome, isWorkspaceScreen, workspacePath } from "@/lib/paths";
import {
  CHAT_PRESET_ID,
  type CustomSection,
  DEFAULT_PRESET_ID,
  MAX_RECENTS,
  type SidebarItemId,
  type SidebarPreset,
  type SidebarSectionId,
  activePreset,
  addCustomSection,
  addedTarget,
  defaultItems,
  isBuiltIn,
  itemKind,
  moveId,
  newPresetId,
  orderTeamspaces,
  removeCustomSection,
  removeItem,
  visibleItems,
} from "@/lib/sidebar-prefs";
import { readStorage, writeStorage } from "@/lib/storage";
import type { SidebarNode, SidebarTeamspace, SidebarTree } from "@/server/db/queries/sidebar";
import {
  CalendarDays,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsRight,
  ChevronsUpDown,
  Clock3,
  Database,
  ExternalLink,
  EyeOff,
  FileText,
  Grid3X3,
  Hash,
  Home,
  Inbox,
  LayoutGrid,
  LayoutTemplate,
  Link2,
  Lock,
  LogOut,
  Mail,
  MessageSquare,
  MessageSquarePlus,
  MoreHorizontal,
  PanelLeft,
  Plus,
  Search,
  Settings,
  Settings2,
  SquarePen,
  Tag,
  Trash2,
  UserPlus,
  X,
} from "@/ui/icons";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Fragment,
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "../context-menu";
import { ErrorBoundary } from "../error-boundary";
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "../menu";
import { ContextMenuEntries, EntriesContextMenu, MenuEntries } from "../menu-entries";
import { GettingStarted } from "../onboarding/getting-started";
import { markOnboardingStep } from "../onboarding/use-onboarding";
import { PageIcon } from "../page-icon";
import { PageTitle } from "../page-title";
import { Popover, PopoverAnchor, PopoverContent } from "../popover";
import { DatabaseTemplatesHost } from "../templates/database-picker";
import { TemplatesHost, openTemplates } from "../templates/host";
import { useToast } from "../toast";
import { Tooltip } from "../tooltip";
import { useLatch } from "../use-latch";
import { useInDesktop } from "./desktop-mode";
import { useLeftPagesSweep } from "./discard-on-leave";
import { FAVORITE_EVENT, type FavoriteToggle, setFavoriteIds } from "./favorites";
import { onFirstLine } from "./first-line";
import { HeaderButton, headerButtonClass } from "./header-button";
import { patchInbox } from "./inbox-store";
import { markLanded, useLanded } from "./landed";
import { MoveToHost } from "./move-to-host";
import {
  announceNavigation,
  announceNewPage,
  peekNavigation,
  subscribeNavigation,
} from "./nav-intent";
import { offerDatabaseTemplates } from "./new-database";
import { NEW_PAGE_COMBO } from "./new-page-key";
import { LinkContextMenu, PageContextMenu, PageMenuBody, useLinkActions } from "./page-actions";
import { useWorkspace } from "./providers";
import { DESKTOP_INBOX_EVENT } from "./shell-events";
import { type Shortcut, removeShortcut, singularLabel, useShortcuts } from "./shortcuts";
import { useLeaveTeamspace } from "./teamspace-leave";

// Shortcuts saved before labels were made singular still read "New Tasks"; tidy them on display.
const shortcutLabel = (s: Shortcut) =>
  s.templateId === null && s.label.startsWith("New ")
    ? `New ${singularLabel(s.label.slice(4))}`
    : s.label;
import { Button } from "../button";
import { EMPTY_SEARCH, searchQueryString } from "../search/search-params";
import {
  SECTIONS_KEY,
  addButtonClass,
  navRowClass,
  readJson,
  rowClass,
  useDisclosure,
} from "./sidebar-bits";
import {
  ChannelRows,
  ChatSidebarProvider,
  ConversationRows,
  CustomSectionRows,
  PlacedChatRows,
  SidebarSectionDialogs,
  customSectionEntries,
  newSectionEntry,
  openAddToSection,
  useChannelCount,
  useChatDragging,
  useChatDrop,
  useChatSidebarValue,
  useConversationCount,
} from "./sidebar-chat";
import {
  DropIndicator,
  type MoveTarget,
  SidebarDndProvider,
  insideClass,
  leftElement,
  useSidebarDnd,
  useSpringOpen,
  zoneFromEvent,
} from "./sidebar-dnd";
import {
  EDIT_LAYOUT_EVENT,
  LayoutEditor,
  LayoutTabs,
  useAvailable,
  usePageInfo,
} from "./sidebar-layouts";
import { updateSidebarPrefs, useSidebarPrefs } from "./sidebar-prefs";
import {
  TeamspaceDialogsHost,
  openCreateTeamspace,
  openTeamspaceBrowser,
  openTeamspaceSettings,
} from "./teamspace-dialogs";
import { TeamspaceTile, teamspaceHref } from "./teamspace-tile";
import { TrashPopover } from "./trash-popover";
import { inDesktopSidebar, warmPageBody } from "./warm";
import { AccountMenu, WorkspaceContextMenu } from "./workspace-switcher";

const MIN_WIDTH = 180;
const MAX_WIDTH = 480;
const DEFAULT_WIDTH = 240;
const WIDTH_KEY = "easel-sidebar-width";
const PEEK_CLOSE_DELAY = 220;
const INDENT_BASE = 4;
const INDENT_STEP = 12;
const EXPANDED_KEY = "easel-sidebar-expanded";
const PAGE_PATH = /^\/([0-9A-HJKMNP-TV-Z]{26})(?:\/|$)/;

const clampWidth = (value: number) => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, value));

const publishWidth = (value: number) =>
  document.documentElement.style.setProperty("--sidebar-width", `${value}px`);

const loadInboxPanel = () => import("./inbox-panel");

const InboxPanel = dynamic(() => loadInboxPanel().then((m) => m.InboxPanel), { ssr: false });

type Container = {
  parentType: MoveTarget["parentType"];
  parentId: string | null;
};

/**
 * "New base" is offered from every create menu in the tree, several components deep. They ask
 * for one with this event and the sidebar root, which owns the tree data, creates it.
 */
const CREATE_BASE_EVENT = "easel:create-base";
/** The new-page shortcut asks the sidebar to create a private page, so it gets the same
 * optimistic row, hand-off and caret-in-title as the "+" buttons. */
export const CREATE_PAGE_EVENT = "easel:create-page";
const requestBase = (container: Container) =>
  window.dispatchEvent(new CustomEvent<Container>(CREATE_BASE_EVENT, { detail: container }));

type Notify = ReturnType<typeof useToast>["toast"];
type Teamspace = SidebarTeamspace;
type MetaPatch = { title?: string; icon?: unknown; firstLine?: string };

const TOGGLE_ALL = "easel:sidebar-toggle-all";
const EXPAND_ALL_DEPTH = 3;
const EXPAND_ALL_WINDOW = 4000;

type ToggleAll = { section: string; open: boolean };

let lastExpandAll: { section: string; at: number } | null = null;

/** Opens or closes every page tree in a sidebar section; opening goes a few levels deep. */
function toggleAll(section: string, open: boolean) {
  lastExpandAll = open ? { section, at: Date.now() } : null;
  window.dispatchEvent(new CustomEvent<ToggleAll>(TOGGLE_ALL, { detail: { section, open } }));
}

const expandingAll = (section: string) =>
  !!lastExpandAll &&
  reaches(lastExpandAll.section, section) &&
  Date.now() - lastExpandAll.at < EXPAND_ALL_WINDOW;

const SectionContext = createContext("");

/** A section id is `teamspaces` or `teamspaces:<id>`; an event for the parent reaches the children. */
const reaches = (target: string, section: string) =>
  target === section || section.startsWith(`${target}:`);

function useToggleAll(section: string, apply: (open: boolean) => void) {
  const applyRef = useRef(apply);
  applyRef.current = apply;
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<ToggleAll>).detail;
      if (reaches(detail.section, section)) applyRef.current(detail.open);
    };
    window.addEventListener(TOGGLE_ALL, handler);
    return () => window.removeEventListener(TOGGLE_ALL, handler);
  }, [section]);
}

type ActiveStore = {
  path: string;
  subscribe: (listener: () => void) => () => void;
  notify: () => void;
};

function createActiveStore(path: string): ActiveStore {
  const listeners = new Set<() => void>();
  return {
    path,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify: () => {
      for (const listener of listeners) listener();
    },
  };
}

const ActivePathContext = createContext<ActiveStore>(createActiveStore(""));

/** Carries the ancestors of the open page (PageChrome dispatches it), so the tree can open them. */
export const REVEAL_EVENT = "easel:reveal-path";
const reveal = { ids: new Set<string>(), listeners: new Set<() => void>() };
if (typeof window !== "undefined") {
  window.addEventListener(REVEAL_EVENT, (event) => {
    reveal.ids = new Set((event as CustomEvent<string[]>).detail ?? []);
    for (const listener of reveal.listeners) listener();
  });
}
const subscribeReveal = (listener: () => void) => {
  reveal.listeners.add(listener);
  return () => {
    reveal.listeners.delete(listener);
  };
};
function useRevealed(id: string) {
  return useSyncExternalStore(
    subscribeReveal,
    () => reveal.ids.has(id),
    () => false,
  );
}

function useIsActive(id: string) {
  const store = useContext(ActivePathContext);
  const read = () => store.path === `/${id}`;
  return useSyncExternalStore(store.subscribe, read, read);
}

const isPlainClick = (e: React.MouseEvent) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

function usePrefetchOnIntent(href: string, kind?: SidebarNode["kind"]) {
  const router = useRouter();
  // Once the pointer or a finger reaches the row, its Link is switched to a full prefetch:
  // the page's own data (not just the loading shell) is fetched then, so the click lands on
  // it already there. Spread after `prefetch={false}`, so rows nobody reaches cost nothing.
  const [hot, setHot] = useState(false);
  return useMemo(() => {
    let done = false;
    const prefetch = () => {
      if (done) return;
      router.prefetch(href);
      // Desktop's sidebar passes the address on to the tab, which keeps it for half a minute:
      // every hover is worth passing on, and its own Link must not fetch the page here too.
      if (inDesktopSidebar()) return;
      done = true;
      warmPageBody(kind);
      setHot(true);
    };
    // Touch has no hover: the finger-down moment is the earliest sign of a tap.
    return {
      onPointerEnter: prefetch,
      onFocus: prefetch,
      onTouchStart: prefetch,
      ...(hot ? { prefetch: true as const } : {}),
    };
  }, [router, href, kind, hot]);
}

function useNavigateTo() {
  const store = useContext(ActivePathContext);
  return useCallback(
    (e: React.MouseEvent, node: Pick<SidebarNode, "id" | "title" | "icon" | "kind">) => {
      if (!isPlainClick(e)) return;
      announceNavigation({ id: node.id, title: node.title, icon: node.icon, kind: node.kind });
      const path = `/${node.id}`;
      if (store.path === path) return;
      store.path = path;
      store.notify();
    },
    [store],
  );
}

const expandedIds = () => new Set(readJson<string[]>(EXPANDED_KEY, []));

function rememberExpanded(id: string, open: boolean) {
  const ids = expandedIds();
  if (open === ids.has(id)) return;
  if (open) ids.add(id);
  else ids.delete(id);
  writeStorage(EXPANDED_KEY, JSON.stringify([...ids].slice(-200)));
}

function findNode(tree: SidebarTree, id: string): SidebarNode | null {
  const lists = [
    tree.recents,
    tree.favorites,
    tree.private,
    tree.shared,
    ...tree.teamspaces.map((ts) => ts.pages),
  ];
  for (const list of lists) {
    const found = list.find((node) => node.id === id);
    if (found) return found;
  }
  return null;
}

function bumpRecent(tree: SidebarTree, id: string): SidebarTree {
  if (tree.recents[0]?.id === id) return tree;
  const intent = peekNavigation();
  const known =
    findNode(tree, id) ??
    (intent?.id === id
      ? {
          id,
          title: intent.title ?? "",
          icon: intent.icon,
          kind: intent.kind ?? "page",
          hasChildren: false,
          parentId: null,
          parentType: "page",
          sortIndex: 0,
        }
      : null);
  if (!known) return tree;
  const recents = [known, ...tree.recents.filter((node) => node.id !== id)].slice(0, MAX_RECENTS);
  return { ...tree, recents };
}

const collapseClass = (open: boolean, animate: boolean) =>
  cn(
    "grid",
    animate &&
      "transition-[grid-template-rows] duration-(--dur-collapse) ease-(--ease-out) [&>*]:transition-opacity [&>*]:duration-(--dur-fade)",
    open ? "grid-rows-[1fr] [&>*]:opacity-100" : "grid-rows-[0fr] [&>*]:opacity-0",
  );

function patchList(list: SidebarNode[], id: string, patch: MetaPatch) {
  if (!list.some((node) => node.id === id)) return list;
  return list.map((node) => (node.id === id ? { ...node, ...patch } : node));
}

function patchTree(tree: SidebarTree, id: string, patch: MetaPatch): SidebarTree {
  const recents = patchList(tree.recents, id, patch);
  const favorites = patchList(tree.favorites, id, patch);
  const priv = patchList(tree.private, id, patch);
  const shared = patchList(tree.shared, id, patch);
  const teamspaces = tree.teamspaces.map((ts) => {
    const pages = patchList(ts.pages, id, patch);
    return pages === ts.pages ? ts : { ...ts, pages };
  });
  const changed =
    recents !== tree.recents ||
    favorites !== tree.favorites ||
    priv !== tree.private ||
    shared !== tree.shared ||
    teamspaces.some((ts, i) => ts !== tree.teamspaces[i]);
  return changed ? { ...tree, recents, favorites, teamspaces, private: priv, shared } : tree;
}

function onPageMeta(apply: (id: string, patch: MetaPatch) => void) {
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ id?: unknown; title?: unknown; icon?: unknown } | null>)
      .detail;
    if (!detail || typeof detail.id !== "string") return;
    const patch: MetaPatch = {};
    if (typeof detail.title === "string") patch.title = detail.title;
    if (detail.icon !== undefined) patch.icon = detail.icon;
    if (!("title" in patch) && !("icon" in patch)) return;
    apply(detail.id, patch);
  };
  window.addEventListener("easel:page-meta", handler);
  window.addEventListener("easel:page-title", handler);
  // An untitled page is listed by its first line, which follows the body as it is typed.
  const offLine = onFirstLine((id, firstLine) => apply(id, { firstLine }));
  return () => {
    window.removeEventListener("easel:page-meta", handler);
    window.removeEventListener("easel:page-title", handler);
    offLine();
  };
}

const sameNode = (a: SidebarNode, b: SidebarNode) =>
  a.title === b.title &&
  (a.firstLine ?? "") === (b.firstLine ?? "") &&
  a.kind === b.kind &&
  a.hasChildren === b.hasChildren &&
  a.parentId === b.parentId &&
  a.parentType === b.parentType &&
  a.sortIndex === b.sortIndex &&
  JSON.stringify(a.icon) === JSON.stringify(b.icon);

function reuseNodes(prev: SidebarNode[], next: SidebarNode[]) {
  const byId = new Map(prev.map((node) => [node.id, node]));
  const merged = next.map((node) => {
    const old = byId.get(node.id);
    return old && sameNode(old, node) ? old : node;
  });
  return merged.length === prev.length && merged.every((node, i) => node === prev[i])
    ? prev
    : merged;
}

const sameTeamspaceMeta = (a: Teamspace, b: Teamspace) =>
  a.name === b.name &&
  a.icon === b.icon &&
  a.access === b.access &&
  a.color === b.color &&
  a.memberCount === b.memberCount &&
  a.role === b.role &&
  a.canManage === b.canManage &&
  a.landingPageId === b.landingPageId &&
  a.sort === b.sort;

function reuseTree(prev: SidebarTree, next: SidebarTree): SidebarTree {
  if (prev === next) return prev;
  const teamspaces = next.teamspaces.map((ts) => {
    const old = prev.teamspaces.find((o) => o.id === ts.id);
    if (!old) return ts;
    const pages = reuseNodes(old.pages, ts.pages);
    return pages === old.pages && sameTeamspaceMeta(old, ts) ? old : { ...ts, pages };
  });
  const merged = {
    recents: reuseNodes(prev.recents, next.recents),
    favorites: reuseNodes(prev.favorites, next.favorites),
    teamspaces:
      teamspaces.length === prev.teamspaces.length &&
      teamspaces.every((ts, i) => ts === prev.teamspaces[i])
        ? prev.teamspaces
        : teamspaces,
    private: reuseNodes(prev.private, next.private),
    shared: reuseNodes(prev.shared, next.shared),
    prefs:
      next.prefs && prev.prefs && next.prefs.updatedAt === prev.prefs.updatedAt
        ? prev.prefs
        : (next.prefs ?? prev.prefs),
  };
  return merged.recents === prev.recents &&
    merged.favorites === prev.favorites &&
    merged.teamspaces === prev.teamspaces &&
    merged.private === prev.private &&
    merged.shared === prev.shared &&
    merged.prefs === prev.prefs
    ? prev
    : merged;
}

export const Sidebar = memo(function Sidebar({
  tree,
  onOpenSearch,
  collapsed,
  onCollapsedChange,
  mobile = false,
  mobileOpen = false,
  onMobileClose,
}: {
  tree: SidebarTree;
  onOpenSearch: () => void;
  collapsed: boolean;
  onCollapsedChange: (v: boolean) => void;
  /** Render as an overlay drawer rather than an inline column. */
  mobile?: boolean;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}) {
  const { user, workspace, unreadCount, setUnreadCount } = useWorkspace();
  const ai = useAi();
  const guest = user.role === "guest";
  const { toast } = useToast();
  const links = useLinkActions();
  const router = useRouter();
  const pathname = usePathname();
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [peeking, setPeeking] = useState(false);
  const [resizing, setResizing] = useState(false);
  const inDesktop = useInDesktop();
  const [animate, setAnimate] = useState(false);
  const [data, setData] = useState(tree);
  const [prefs, updatePrefs] = useSidebarPrefs(data.prefs, workspace.id);
  const chat = useOptionalChat();
  const chatBase = workspacePath(workspace.slug, "chat");
  const onChatRoute = pathname === chatBase || pathname.startsWith(`${chatBase}/`);
  // On Easel Chat's screens the sidebar shows the Chat layout (its rooms), without changing
  // the saved choice: leaving chat puts back whatever was picked. Picking a tab while there wins.
  // Easel Chat for this person: a member, in a workspace that has it on.
  const chatOn = !!chat?.enabled;
  const hasChatPreset = chatOn && prefs.presets.some((p) => p.id === CHAT_PRESET_ID);
  // Derived from the address, so the chat layout swaps in the same render as the route does
  // (a state set from an effect would show the wrong layout for a frame on every page change).
  const [pickedInChat, setPickedInChat] = useState(false);
  useEffect(() => {
    if (!onChatRoute) setPickedInChat(false);
  }, [onChatRoute]);
  const chatOverride = onChatRoute && hasChatPreset && !pickedInChat;
  const viewPrefs = useMemo(
    () =>
      chatOverride && prefs.activePresetId !== CHAT_PRESET_ID
        ? { ...prefs, activePresetId: CHAT_PRESET_ID }
        : prefs,
    [prefs, chatOverride],
  );
  const preset = activePreset(viewPrefs);
  const items = useMemo(() => visibleItems(viewPrefs), [viewPrefs]);
  const [inboxOpen, setInboxOpen] = useState(false);
  const shortcuts = useShortcuts(workspace.id);
  const asideRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Opening the phone drawer answers "where am I?": focus lands on the current page's row
  // (or the first control) and that row is scrolled into view.
  useEffect(() => {
    if (!mobile || !mobileOpen) return;
    // The drawer starts its slide from visibility: hidden, so keep trying for a few frames
    // until it can take focus.
    let frame = 0;
    let tries = 0;
    const attempt = () => {
      const aside = asideRef.current;
      // A row in the list, not the tab row (a focused tab would pop its tooltip).
      const current = aside?.querySelector<HTMLElement>('.easel-scroll [aria-current="page"]');
      const target = current ?? aside?.querySelector<HTMLElement>("button, a[href]");
      target?.focus({ preventScroll: true });
      if (target && document.activeElement === target) {
        current?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (++tries < 15) frame = requestAnimationFrame(attempt);
    };
    frame = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(frame);
  }, [mobile, mobileOpen]);
  const widthRef = useRef(DEFAULT_WIDTH);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inboxButtonRef = useRef<HTMLButtonElement | null>(null);
  const inboxOpenRef = useRef(false);
  const refreshSeq = useRef(0);
  // Pages left unused in a tab that was since closed are discarded from here (see the module).
  useLeftPagesSweep();
  const pathStoreRef = useRef<ActiveStore | null>(null);
  pathStoreRef.current ??= createActiveStore(pathname);
  const pathStore = pathStoreRef.current;

  useLayoutEffect(() => {
    if (pathStore.path === pathname) return;
    pathStore.path = pathname;
    pathStore.notify();
  }, [pathStore, pathname]);

  // The highlight moves with the click wherever it was (a card on Home, a search result, a
  // link), as it does for the tree's own rows, and goes back if that navigation is dropped.
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  useEffect(
    () =>
      subscribeNavigation(() => {
        const intent = peekNavigation();
        const path = intent ? `/${intent.id}` : pathnameRef.current;
        if (pathStore.path === path) return;
        pathStore.path = path;
        pathStore.notify();
      }),
    [pathStore],
  );

  useEffect(() => setData((prev) => reuseTree(prev, tree)), [tree]);

  useEffect(() => {
    const match = PAGE_PATH.exec(pathname);
    if (match) setData((prev) => bumpRecent(prev, match[1]!));
  }, [pathname]);

  const inboxMounted = useLatch(inboxOpen);
  inboxOpenRef.current = inboxOpen;

  const toggleInbox = useCallback(() => setInboxOpen((open) => !open), []);

  const closeInbox = useCallback((options?: { restoreFocus?: boolean }) => {
    setInboxOpen(false);
    if (options?.restoreFocus !== false) inboxButtonRef.current?.focus({ preventScroll: true });
  }, []);

  const warmInbox = useCallback(() => {
    void loadInboxPanel().then((m) => m.warmInbox(workspace.id));
  }, [workspace.id]);

  useEffect(() => setInboxOpen(false), [pathname, collapsed, mobile]);

  // Easel Desktop's title-bar Inbox: the panel beside the sidebar, or the inbox screen when
  // there's no sidebar to sit beside.
  const inboxRoute = workspacePath(workspace.slug, "inbox");
  useEffect(() => {
    const open = () => {
      if (collapsed || mobile) router.push(inboxRoute);
      else toggleInbox();
    };
    window.addEventListener(DESKTOP_INBOX_EVENT, open);
    return () => window.removeEventListener(DESKTOP_INBOX_EVENT, open);
  }, [collapsed, mobile, router, inboxRoute, toggleInbox]);

  useEffect(() => setFavoriteIds(data.favorites.map((node) => node.id)), [data.favorites]);

  // Favourites and Trash answer at once; the reload that follows the server's answer settles
  // the tree (and puts a row back if the server said no).
  useEffect(() => {
    const onFavorite = (event: Event) => {
      const { page, favorite } = (event as CustomEvent<FavoriteToggle>).detail;
      if (favorite) markLanded(page.id, "favorite");
      setData((prev) => {
        const listed = prev.favorites.some((node) => node.id === page.id);
        if (favorite === listed) return prev;
        if (!favorite)
          return { ...prev, favorites: prev.favorites.filter((node) => node.id !== page.id) };
        const known = findNode(prev, page.id);
        const node: SidebarNode = {
          ...(known ?? {
            id: page.id,
            title: page.title ?? "",
            icon: page.icon ?? null,
            kind: page.kind ?? "page",
            hasChildren: false,
            parentId: null,
            parentType: "page",
          }),
          // Sorted last until the server answers, and faded in (.easel-sidebar-new).
          sortIndex: Number.MAX_SAFE_INTEGER,
        };
        return { ...prev, favorites: [...prev.favorites, node] };
      });
    };
    const onTrashed = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string } | null>).detail?.id;
      if (!id) return;
      const drop = (list: SidebarNode[]) =>
        list.some((node) => node.id === id) ? list.filter((node) => node.id !== id) : list;
      setData((prev) => ({
        ...prev,
        favorites: drop(prev.favorites),
        private: drop(prev.private),
        shared: drop(prev.shared),
        recents: drop(prev.recents),
        teamspaces: prev.teamspaces.map((ts) => {
          const pages = drop(ts.pages);
          return pages === ts.pages ? ts : { ...ts, pages };
        }),
      }));
    };
    window.addEventListener(FAVORITE_EVENT, onFavorite);
    window.addEventListener("easel:page-trashed", onTrashed);
    return () => {
      window.removeEventListener(FAVORITE_EVENT, onFavorite);
      window.removeEventListener("easel:page-trashed", onTrashed);
    };
  }, []);

  useLayoutEffect(() => {
    const stored = Number(readStorage(WIDTH_KEY));
    if (stored >= MIN_WIDTH && stored <= MAX_WIDTH) {
      setWidth(stored);
      widthRef.current = stored;
    }
  }, []);

  // A hairline under the header once the list has scrolled, and one over the footer while
  // there is more below it. Written straight to the element so scrolling never re-renders.
  useEffect(() => {
    const scroller = scrollRef.current;
    const aside = asideRef.current;
    if (!scroller || !aside) return;
    const update = () => {
      aside.toggleAttribute("data-scrolled", scroller.scrollTop > 0);
      aside.toggleAttribute(
        "data-more",
        scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1,
      );
    };
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    for (const child of scroller.children) observer.observe(child);
    const mutations = new MutationObserver(() => {
      observer.disconnect();
      observer.observe(scroller);
      for (const child of scroller.children) observer.observe(child);
      update();
    });
    mutations.observe(scroller, { childList: true });
    return () => {
      scroller.removeEventListener("scroll", update);
      observer.disconnect();
      mutations.disconnect();
    };
  }, []);

  // Collapse and peek only animate once the stored state has painted.
  useEffect(() => {
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => setAnimate(true)));
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => publishWidth(width), [width]);

  const refresh = useCallback(async () => {
    const seq = ++refreshSeq.current;
    try {
      const next = await apiGet<SidebarTree>("/api/sidebar");
      if (seq === refreshSeq.current) setData((prev) => reuseTree(prev, next));
    } catch {}
  }, []);

  useEffect(() => {
    const handler = () => void refresh();
    window.addEventListener("easel:sidebar-refresh", handler);
    // A collaborator changed pages (see src/collab/pages-signal.ts): look again.
    window.addEventListener("easel:sidebar-remote", handler);
    return () => {
      window.removeEventListener("easel:sidebar-refresh", handler);
      window.removeEventListener("easel:sidebar-remote", handler);
    };
  }, [refresh]);

  useEffect(() => onPageMeta((id, patch) => setData((prev) => patchTree(prev, id, patch))), []);

  const paintWidth = (next: number) => {
    const clamped = clampWidth(next);
    widthRef.current = clamped;
    if (asideRef.current) asideRef.current.style.width = `${clamped}px`;
    publishWidth(clamped);
    return clamped;
  };

  const commitWidth = (next: number) => {
    const clamped = paintWidth(next);
    setWidth(clamped);
    writeStorage(WIDTH_KEY, String(clamped));
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    setResizing(true);

    const move = (ev: PointerEvent) => {
      handle.setAttribute("aria-valuenow", String(paintWidth(ev.clientX)));
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setResizing(false);
      commitWidth(widthRef.current);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };

  const resetWidth = () => commitWidth(DEFAULT_WIDTH);

  const showCreated = useCallback(
    (id: string, kind: SidebarNode["kind"], container: Container) => {
      const node: SidebarNode = {
        id,
        title: kind === "page" ? "" : "Untitled",
        icon: null,
        kind,
        hasChildren: false,
        parentId: container.parentId,
        parentType: container.parentType,
        sortIndex: Number.MAX_SAFE_INTEGER,
      };
      setData((prev) => {
        if (container.parentType === "workspace_private")
          return { ...prev, private: [...prev.private, node] };
        if (container.parentType === "teamspace")
          return {
            ...prev,
            teamspaces: prev.teamspaces.map((ts) =>
              ts.id === container.parentId ? { ...ts, pages: [...ts.pages, node] } : ts,
            ),
          };
        return prev;
      });
      announceNavigation({
        id,
        title: kind === "base" ? "Untitled base" : kind === "database" ? "Untitled" : "",
        icon: null,
        kind,
        cover: null,
        fresh: true,
      });
      pathStore.path = `/${id}`;
      pathStore.notify();
      router.push(`/${id}`);
      void refresh();
    },
    [pathStore, router, refresh],
  );

  const createPage = useCallback(
    async (container: Container) => {
      // The empty page is on screen, its title taking keys, before the server has answered.
      const made = announceNewPage();
      try {
        const page = await apiPost<{ id: string }>("/api/pages", container);
        markOnboardingStep("page");
        made(page.id);
        showCreated(page.id, "page", container);
      } catch (e) {
        made(null);
        toast((e as Error).message || "Could not create the page", { tone: "error" });
      }
    },
    [showCreated, toast],
  );

  const createBase = useCallback(
    async (container: Container) => {
      try {
        const created = await apiPost<{ base: { id: string } }>("/api/bases", {
          name: "Untitled base",
          parentType: container.parentType,
          parentId: container.parentId,
        });
        showCreated(created.base.id, "base", container);
        if (container.parentType === "page")
          window.dispatchEvent(
            new CustomEvent("easel:sidebar-refresh", { detail: { parentId: container.parentId } }),
          );
      } catch (e) {
        toast((e as Error).message || "Could not create the base", { tone: "error" });
      }
    },
    [showCreated, toast],
  );
  useEffect(() => {
    const onRequest = (event: Event) => void createBase((event as CustomEvent<Container>).detail);
    window.addEventListener(CREATE_BASE_EVENT, onRequest);
    return () => window.removeEventListener(CREATE_BASE_EVENT, onRequest);
  }, [createBase]);
  useEffect(() => {
    const onRequest = () => void createPage({ parentType: "workspace_private", parentId: null });
    window.addEventListener(CREATE_PAGE_EVENT, onRequest);
    return () => window.removeEventListener(CREATE_PAGE_EVENT, onRequest);
  }, [createPage]);

  const createDatabase = useCallback(
    // A blank table at once, the same as "New database inside"; templates are one click away.
    async (container: Container) => {
      try {
        const created = await apiPost<{ databaseId: string }>("/api/databases", {
          ...container,
          title: "Untitled",
          layout: "table",
        });
        showCreated(created.databaseId, "database", container);
        if (container.parentType !== "database")
          offerDatabaseTemplates(toast, created.databaseId, {
            parentType: container.parentType,
            parentId: container.parentId,
          });
      } catch (e) {
        toast((e as Error).message || "Could not create the database", { tone: "error" });
      }
    },
    [showCreated, toast],
  );

  const openPeek = () => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
    setPeeking(true);
  };
  const closePeek = () => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
    if (inboxOpenRef.current) return;
    peekTimer.current = setTimeout(() => setPeeking(false), PEEK_CLOSE_DELAY);
  };

  useEffect(() => {
    if (inboxOpen || !collapsed || mobile) return;
    if (!asideRef.current?.matches(":hover")) closePeek();
  }, [inboxOpen]);

  const visible = mobile ? mobileOpen : !collapsed || peeking;

  const markAllRead = async () => {
    try {
      await apiPost("/api/notifications/read", {});
    } catch {
      toast("Couldn’t mark notifications as read", { tone: "error" });
      return;
    }
    patchInbox(workspace.id);
    setUnreadCount(0);
  };

  const inboxPath = workspacePath(workspace.slug, "inbox");
  const inboxEntries: MenuInput[] = [
    {
      type: "item",
      label: inboxOpen ? "Close inbox" : "Open inbox",
      icon: <Inbox size={15} />,
      onSelect: mobile ? () => router.push(inboxPath) : toggleInbox,
    },
    {
      type: "item",
      label: "Open in new tab",
      icon: <ExternalLink size={15} />,
      onSelect: () => window.open(inboxPath, "_blank", "noopener,noreferrer"),
    },
    { type: "separator" },
    {
      type: "item",
      label: "Mark all as read",
      icon: <CheckCheck size={15} />,
      disabled: unreadCount === 0,
      onSelect: () => void markAllRead(),
    },
  ];

  const privateHome: Container = { parentType: "workspace_private", parentId: null };
  const openSettings = () =>
    window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: "" }));
  const settingsPath = workspacePath(workspace.slug, "settings");
  const settingsEntries: MenuInput[] = [
    {
      type: "item",
      label: "Open settings",
      icon: <Settings size={15} />,
      shortcut: "mod+,",
      onSelect: openSettings,
    },
    {
      type: "item",
      label: "Sidebar settings",
      icon: <Settings2 size={15} />,
      onSelect: () =>
        window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: "sidebar" })),
    },
    {
      type: "item",
      label: "Open in new tab",
      icon: <ExternalLink size={15} />,
      onSelect: () => window.open(settingsPath, "_blank", "noopener,noreferrer"),
    },
    {
      type: "item",
      label: "Copy link",
      icon: <Link2 size={15} />,
      onSelect: () => void links.copyLink(settingsPath),
    },
  ];

  const startsCollapsed = (id: SidebarSectionId) => prefs.collapsedByDefault.includes(id);
  // Conversations put in Favourites keep it on screen even with no favourite pages, and while
  // one is being dragged it appears so it can be dropped on.
  const chatSidebar = useChatSidebarValue({ prefs, items, teamspaces: data.teamspaces });
  const favoriteRooms = chatSidebar.placed.get("favorites")?.length ?? 0;
  const chatDragging = useChatDragging();
  // The Agents section (Easel Agent and custom agents) exists whenever either is on.
  const aiHub = ai.can("agent") || ai.can("customAgents");
  const canChat = ai.can("agent") && !guest;
  const chatUnread = useAgentUnread(canChat);
  const homePath = workspacePath(workspace.slug);
  const mailUnread = useMailUnread();
  const screenPath = (screen: "calendar" | "mail" | "updates" | "templates") =>
    workspacePath(workspace.slug, screen);

  const renderItem = (id: SidebarItemId): React.ReactNode => {
    if (id.startsWith("page:"))
      return <PageShortcut key={id} pageId={addedTarget(id)!} known={known} />;
    if (id.startsWith("row:"))
      return guest ? null : (
        <RowShortcut
          key={id}
          databaseId={addedTarget(id)!}
          known={known}
          onOpen={(rowId) => router.push(`/${rowId}`)}
          toast={toast}
        />
      );
    if (id.startsWith("section:")) {
      const section = prefs.customSections.find((s) => s.id === addedTarget(id));
      return section ? (
        <CustomSectionView
          key={id}
          section={section}
          known={known}
          defaultOpen={!startsCollapsed(id as SidebarSectionId)}
        />
      ) : null;
    }
    if (id.startsWith("teamspace:")) {
      const ts = data.teamspaces.find((t) => t.id === addedTarget(id));
      if (!ts) return null;
      const container: Container = { parentType: "teamspace", parentId: ts.id };
      return (
        <Section
          key={id}
          id={id as `teamspace:${string}`}
          title={ts.name}
          container={container}
          chatDrop={id}
          onCreatePage={() => createPage(container)}
          onCreateDatabase={() => createDatabase(container)}
          extraEntries={[newSectionEntry]}
        >
          <PlacedChatRows section={id} />
          {ts.pages.length ? (
            <TreeList
              nodes={ts.pages}
              depth={0}
              parentType="teamspace"
              parentId={ts.id}
              onRefresh={refresh}
              toast={toast}
            />
          ) : (
            <SidebarRow
              icon={<Plus size={16} />}
              label="Add a page"
              muted
              onClick={() => createPage(container)}
            />
          )}
        </Section>
      );
    }
    switch (id) {
      case "search":
        // Search lives at the top of the sidebar now; layouts saved with it just skip it.
        return null;
      case "home":
        return (
          <NavLink
            key={id}
            icon={<Home size={16} />}
            label="Home"
            href={homePath}
            active={isWorkspaceHome(pathname, workspace.slug)}
          />
        );
      case "chat":
        return (
          <NavLink
            key={id}
            icon={<EaselAgentFace size={18} />}
            label="Chat"
            href={aiPath}
            active={inChat}
            badge={chatUnread}
          />
        );
      case "messages":
        return guest || !chat?.enabled ? null : (
          <NavLink
            key={id}
            icon={<MessageSquare size={16} />}
            label="Easel Chat"
            href={chatBase}
            active={pathname === chatBase}
            badge={chat.totals.mentions}
          />
        );
      case "channels":
      case "direct-messages":
        return guest || !chat?.enabled ? null : (
          <ChatSection
            key={id}
            kind={id}
            defaultOpen={!startsCollapsed(id)}
            showCounts={prefs.showCounts}
          />
        );
      case "calendar":
        return (
          <NavLink
            key={id}
            icon={<CalendarDays size={16} />}
            label="Calendar"
            href={screenPath("calendar")}
            active={isWorkspaceScreen(pathname, workspace.slug, "calendar")}
          />
        );
      case "mail":
        return (
          <NavLink
            key={id}
            icon={<Mail size={16} />}
            label="Mail"
            href="/mail"
            active={pathname === "/mail" || pathname.startsWith("/mail/")}
            badge={mailUnread}
          />
        );
      case "inbox":
        return (
          <EntriesContextMenu key={id} entries={inboxEntries}>
            <span className="contents">
              {mobile ? (
                <NavLink
                  icon={<Inbox size={16} />}
                  label="Inbox"
                  href={inboxPath}
                  active={isWorkspaceScreen(pathname, workspace.slug, "inbox")}
                  badge={unreadCount}
                  noContextMenu
                />
              ) : (
                <NavButton
                  icon={<Inbox size={16} />}
                  label="Inbox"
                  onClick={toggleInbox}
                  active={inboxOpen || isWorkspaceScreen(pathname, workspace.slug, "inbox")}
                  badge={unreadCount}
                  expanded={inboxOpen}
                  controls={INBOX_PANEL_ID}
                  buttonRef={inboxButtonRef}
                  onIntent={warmInbox}
                />
              )}
            </span>
          </EntriesContextMenu>
        );
      case "new-page":
        return (
          <NavButton
            key={id}
            icon={<SquarePen size={16} />}
            label="New page"
            hint={formatCombo(NEW_PAGE_COMBO)}
            onClick={() => createPage(privateHome)}
          />
        );
      case "new-chat":
        return (
          <NavButton
            key={id}
            icon={<MessageSquarePlus size={16} />}
            label="New chat"
            onClick={startChat}
          />
        );
      case "new-database":
        return (
          <NavButton
            key={id}
            icon={<Database size={16} />}
            label="New database"
            onClick={() => createDatabase(privateHome)}
          />
        );
      case "updates":
        return (
          <NavLink
            key={id}
            icon={<Clock3 size={16} />}
            label="Updates"
            href={screenPath("updates")}
            active={isWorkspaceScreen(pathname, workspace.slug, "updates")}
          />
        );
      case "templates":
        return guest ? null : (
          <NavLink
            key={id}
            icon={<LayoutTemplate size={16} />}
            label="Templates"
            href={screenPath("templates")}
            active={isWorkspaceScreen(pathname, workspace.slug, "templates")}
          />
        );
      case "trash":
        return (
          <LinkContextMenu key={id} href={workspacePath(workspace.slug, "trash")}>
            <div className="easel-sidebar-trash">
              <TrashPopover mobile={mobile} />
            </div>
          </LinkContextMenu>
        );
      case "settings":
        return (
          <EntriesContextMenu key={id} entries={settingsEntries}>
            <span className="contents">
              <NavButton
                icon={<Settings size={16} />}
                label="Settings"
                hint={formatCombo("mod+,")}
                onClick={openSettings}
              />
            </span>
          </EntriesContextMenu>
        );
      case "recents":
        return data.recents.length ? (
          <Section key={id} id="recents" title="Recents" defaultOpen={!startsCollapsed("recents")}>
            {data.recents.slice(0, prefs.recentsLimit).map((node) => (
              <RecentRow key={node.id} node={node} />
            ))}
          </Section>
        ) : null;
      case "favorites":
        return (
          <Fragment key={id}>
            {data.favorites.length || favoriteRooms || chatDragging ? (
              <Section
                id="favorites"
                title="Favourites"
                count={prefs.showCounts ? data.favorites.length + favoriteRooms : undefined}
                defaultOpen={!startsCollapsed("favorites")}
                chatDrop="favorites"
              >
                <PlacedChatRows section="favorites" />
                <TreeList nodes={data.favorites} depth={0} onRefresh={refresh} toast={toast} />
              </Section>
            ) : null}
            {shortcuts.length && !guest ? (
              <Section id="shortcuts" title="Shortcuts">
                {shortcuts.map((shortcut) => (
                  <ShortcutRow
                    key={shortcut.id}
                    shortcut={shortcut}
                    workspaceId={workspace.id}
                    onOpen={(rowId) => router.push(`/${rowId}`)}
                    toast={toast}
                  />
                ))}
              </Section>
            ) : null}
          </Fragment>
        );
      case "agents":
        // Easel Agent and custom agents, whenever either is on; hideable like any section.
        return guest || !aiHub ? null : (
          <Section
            key={id}
            id="agents"
            title="Agents"
            defaultOpen={!startsCollapsed("agents")}
            onAdd={
              ai.can("customAgents") && ai.canBuild
                ? () => router.push(workspacePath(workspace.slug, "ai/agents/new"))
                : undefined
            }
            addLabel="New agent"
          >
            <SidebarAgentRows />
          </Section>
        );
      case "teamspaces":
        return guest ? null : (
          <TeamspacesSection
            key={id}
            teamspaces={data.teamspaces}
            hidden={prefs.hiddenTeamspaces}
            order={prefs.teamspaceOrder}
            showCounts={prefs.showCounts}
            defaultOpen={!startsCollapsed("teamspaces")}
            onReorder={(teamspaceOrder) => updatePrefs({ teamspaceOrder })}
            onHide={(tsId) =>
              updatePrefs((prev) => ({ hiddenTeamspaces: [...prev.hiddenTeamspaces, tsId] }))
            }
            onCreatePage={createPage}
            onCreateDatabase={createDatabase}
            onRefresh={refresh}
            toast={toast}
          />
        );
      case "shared":
        return data.shared.length ? (
          <Section
            key={id}
            id="shared"
            title="Shared"
            count={prefs.showCounts ? data.shared.length : undefined}
            defaultOpen={!startsCollapsed("shared")}
          >
            <TreeList nodes={data.shared} depth={0} onRefresh={refresh} toast={toast} />
          </Section>
        ) : null;
      case "private":
        return (
          <Section
            key={id}
            id="private"
            title="Private"
            count={prefs.showCounts ? data.private.length : undefined}
            defaultOpen={!startsCollapsed("private")}
            container={privateHome}
            onCreatePage={() => createPage(privateHome)}
            onCreateDatabase={() => createDatabase(privateHome)}
          >
            {data.private.length ? (
              <TreeList
                nodes={data.private}
                depth={0}
                parentType="workspace_private"
                parentId={null}
                onRefresh={refresh}
                toast={toast}
              />
            ) : (
              <SidebarRow
                icon={<Plus size={16} />}
                label="Add a page"
                muted
                onClick={() => createPage(privateHome)}
              />
            )}
          </Section>
        );
    }
  };

  const aiPath = workspacePath(workspace.slug, "ai");
  const inChat = pathname === aiPath || pathname.startsWith(`${aiPath}/`);
  const available = useAvailable({ canChat, aiHub, guest, rooms: chatOn });
  // The active layout's items, as runs of shortcuts and single sections, in its own order. The
  // shortcuts after the last section are the quieter ones (Updates, Trash…) and sit at the foot.
  const shownItems = items.filter((id) => id !== "search" && (!isBuiltIn(id) || available(id)));
  const groups: { kind: "nav" | "section"; ids: SidebarItemId[] }[] = [];
  for (const id of shownItems) {
    const kind = itemKind(id);
    const last = groups[groups.length - 1];
    if (kind === "nav" && last?.kind === "nav") last.ids.push(id);
    else groups.push({ kind, ids: [id] });
  }
  const lastSection = groups.map((g) => g.kind).lastIndexOf("section");
  // The quieter rows after the last section are pinned to the foot rather than scrolling away.
  const footGroup =
    lastSection !== -1 &&
    groups.length - 1 > lastSection &&
    groups[groups.length - 1]!.kind === "nav"
      ? groups[groups.length - 1]!
      : null;
  const bodyGroups = footGroup ? groups.slice(0, -1) : groups;
  const known = useCallback((id: string) => findNode(data, id), [data]);

  // Editing a layout in place (the tabs' "Edit layout", a new layout, Settings > Sidebar).
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    const onEdit = (event: Event) => {
      const id = (event as CustomEvent<string | undefined>).detail;
      if (id) updatePrefs({ activePresetId: id });
      setEditing(true);
    };
    window.addEventListener(EDIT_LAYOUT_EVENT, onEdit);
    return () => window.removeEventListener(EDIT_LAYOUT_EVENT, onEdit);
  }, [updatePrefs]);
  const newLayout = () => {
    const id = newPresetId(prefs.presets);
    const layout: SidebarPreset = {
      id,
      name: `Layout ${prefs.presets.length + 1}`,
      icon: "star",
      items: defaultItems().map((item) => ({ ...item, visible: false })),
    };
    updatePrefs((prev) => ({ presets: [...prev.presets, layout], activePresetId: id }));
    setEditing(true);
  };
  const duplicateLayout = (id: string) => {
    const from = prefs.presets.find((p) => p.id === id);
    if (!from) return;
    const copy: SidebarPreset = {
      ...from,
      id: newPresetId(prefs.presets),
      name: `${from.name} copy`.slice(0, 40),
      items: from.items.map((item) => ({ ...item })),
    };
    updatePrefs((prev) => ({ presets: [...prev.presets, copy], activePresetId: copy.id }));
  };
  const deleteLayout = (id: string) => {
    const before = prefs;
    updatePrefs((prev) => ({
      presets: prev.presets.filter((p) => p.id !== id),
      activePresetId: prev.activePresetId === id ? DEFAULT_PRESET_ID : prev.activePresetId,
    }));
    if (preset.id === id) setEditing(false);
    toast("Layout deleted", {
      action: {
        label: "Undo",
        onClick: () =>
          updatePrefs({ presets: before.presets, activePresetId: before.activePresetId }),
      },
    });
  };

  // A new conversation with Easel Agent: on the agent's own page, a fresh one there; anywhere
  // else, in the panel beside whatever is open.
  const startChat = () => {
    if (inChat) router.push(aiPath);
    else openAgent({ fresh: true });
    if (mobile) onMobileClose?.();
  };

  // The header's New button: what to make, as Notion's does. Chat only where there is an agent.
  const createEntries: MenuInput[] = [
    {
      type: "item",
      label: "Page",
      icon: <FileText size={15} />,
      shortcut: NEW_PAGE_COMBO,
      onSelect: () => createPage(privateHome),
    },
    ...(canChat
      ? [
          {
            type: "item" as const,
            label: "Chat",
            icon: <MessageSquarePlus size={15} />,
            onSelect: startChat,
          },
        ]
      : []),
    {
      type: "item",
      label: "Database",
      icon: <Database size={15} />,
      onSelect: () => createDatabase(privateHome),
    },
    {
      type: "item",
      label: "Base",
      icon: <Grid3X3 size={15} />,
      onSelect: () => createBase(privateHome),
    },
    { type: "separator" },
    {
      type: "item",
      label: "From template",
      icon: <LayoutTemplate size={15} />,
      onSelect: () => openTemplates({ parentType: "workspace_private", parentId: null }),
    },
  ];
  const newButton = (
    <Menu>
      <Tooltip label="New" shortcut={NEW_PAGE_COMBO}>
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label="New"
            data-tour="page"
            className={cn(
              headerButtonClass({ size: mobile ? "touch" : "default" }),
              "data-[state=open]:bg-[var(--sidebar-active)] data-[state=open]:text-[var(--text-primary)]",
            )}
          >
            <SquarePen size={16} />
          </button>
        </MenuTrigger>
      </Tooltip>
      <MenuContent align="start" className="w-[200px]">
        <MenuEntries entries={createEntries} />
      </MenuContent>
    </Menu>
  );

  // The quieter rows either sit under the list or tuck into the ⋯ menu beside the workspace
  // switcher (Settings > Sidebar). The menu always has the way to the sidebar's settings.
  const footIds = footGroup?.ids ?? [];
  const footRows = footIds.filter((id) => !prefs.footMenu.includes(id as never));
  const footMenuIds = footIds.filter((id) => prefs.footMenu.includes(id as never));
  const moreEntries: MenuInput[] = [
    ...footMenuIds.flatMap((id): MenuInput[] => {
      switch (id) {
        case "updates":
          return [
            {
              type: "item",
              label: "Updates",
              icon: <Clock3 size={15} />,
              onSelect: () => router.push(screenPath("updates")),
            },
          ];
        case "templates":
          return [
            {
              type: "item",
              label: "Templates",
              icon: <LayoutTemplate size={15} />,
              onSelect: () => router.push(screenPath("templates")),
            },
          ];
        case "trash":
          return [
            {
              type: "item",
              label: "Trash",
              icon: <Trash2 size={15} />,
              onSelect: () => router.push(workspacePath(workspace.slug, "trash")),
            },
          ];
        case "settings":
          return [
            {
              type: "item",
              label: "Settings",
              icon: <Settings size={15} />,
              shortcut: "mod+,",
              onSelect: openSettings,
            },
          ];
        default:
          return [];
      }
    }),
    ...(footMenuIds.length ? [{ type: "separator" } as MenuInput] : []),
    {
      type: "item",
      label: "Sidebar settings",
      icon: <Settings2 size={15} />,
      onSelect: () =>
        window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: "sidebar" })),
    },
  ];
  const moreButton = (
    <Menu>
      <Tooltip label="More" side="top">
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label="More"
            className={cn(
              headerButtonClass({ size: mobile ? "touch" : "default" }),
              "data-[state=open]:bg-[var(--sidebar-active)] data-[state=open]:text-[var(--text-primary)]",
            )}
          >
            <MoreHorizontal size={16} />
          </button>
        </MenuTrigger>
      </Tooltip>
      <MenuContent side="top" align="end" className="w-[210px]">
        <MenuEntries entries={moreEntries} />
      </MenuContent>
    </Menu>
  );

  const peekable = collapsed && !mobile && prefs.peekOnHover;
  // The floating look, kept when the sidebar is pinned open (it always has it while peeking).
  const floating = !mobile && prefs.floating;

  return (
    <SidebarDndProvider onMoved={refresh}>
      <ChatSidebarProvider value={chatSidebar}>
        <ActivePathContext.Provider value={pathStore}>
          {peekable ? (
            <div
              className="fixed left-0 top-0 z-30 h-full w-3"
              onMouseEnter={openPeek}
              onMouseLeave={closePeek}
              aria-hidden
            />
          ) : null}
          <aside
            ref={asideRef}
            data-density={prefs.density}
            data-guides={prefs.indentGuides || undefined}
            // Collapsed and not peeking: sidebar.css times the way out (it slides away whole).
            data-away={(!mobile && collapsed && !peeking) || undefined}
            onMouseEnter={peekable ? openPeek : undefined}
            onMouseLeave={collapsed && !mobile ? closePeek : undefined}
            className={cn(
              "easel-sidebar relative z-30 flex h-full shrink-0 flex-col bg-[var(--bg-sidebar)] text-[14px]",
              // The drawer leaves quicker than it arrives, with the backdrop (.easel-drawer timing).
              mobile &&
                (mobileOpen
                  ? "transition-transform duration-(--dur-panel) ease-(--ease-spatial)"
                  : "transition-transform duration-(--dur-modal-out) ease-(--ease-exit)"),
              !mobile && animate && !resizing && "easel-sidebar-motion",
              mobile && "easel-touch-scroll fixed inset-y-0 left-0 z-50",
              mobile && !mobileOpen && "-translate-x-full",
            )}
            style={
              mobile
                ? {
                    width: "min(86vw, 320px)",
                    height: "100%",
                    paddingTop: "var(--safe-top)",
                    paddingBottom: "var(--safe-bottom)",
                    boxShadow: mobileOpen ? "var(--shadow-popover)" : undefined,
                    visibility: mobileOpen ? "visible" : "hidden",
                    // Tailwind's -translate-x-full sets `translate`, not `transform`.
                    transitionProperty: "translate, visibility",
                  }
                : {
                    width,
                    // Collapsed, the sidebar leaves the layout (negative margin) and floats back
                    // over the page when peeking.
                    marginLeft: collapsed ? "calc(var(--sidebar-width) * -1)" : floating ? 8 : 0,
                    transform: collapsed && peeking ? "translateX(calc(100% + 8px))" : undefined,
                    opacity: collapsed && !peeking ? 0 : 1,
                    visibility: collapsed && !peeking ? "hidden" : "visible",
                    boxShadow:
                      (collapsed && peeking) || (floating && !collapsed)
                        ? "var(--shadow-popover)"
                        : undefined,
                    height: collapsed || floating ? "calc(100% - 16px)" : "100%",
                    marginTop: collapsed || floating ? 8 : 0,
                    borderRadius: collapsed || floating ? 12 : 0,
                  }
            }
            aria-hidden={!visible}
            {...(mobile ? { role: "dialog", "aria-modal": true, "aria-label": "Navigation" } : {})}
          >
            <div className="easel-sidebar-header shrink-0">
              {/* In Easel Desktop the title bar has these (toggle, New, Search), so they aren't
                  drawn at all; the phone drawer keeps its own. (The class hides them for apps
                  from before the server could tell.) */}
              {inDesktop && !mobile ? null : (
                <div
                  className={cn(
                    "flex h-[var(--topbar-height)] items-center gap-1 px-2",
                    !mobile && "easel-desktop-hide",
                  )}
                >
                  {mobile ? (
                    <>
                      <span className="flex-1" />
                      {newButton}
                      <HeaderButton label="Close navigation" onClick={onMobileClose} size="touch">
                        <X size={16} />
                      </HeaderButton>
                    </>
                  ) : (
                    <>
                      <HeaderButton
                        label={collapsed ? "Keep sidebar open" : "Close sidebar"}
                        shortcut="mod+\\"
                        onClick={() => onCollapsedChange(!collapsed)}
                      >
                        {collapsed ? <ChevronsRight size={16} /> : <PanelLeft size={16} />}
                      </HeaderButton>
                      <span className="flex-1" />
                      {newButton}
                    </>
                  )}
                </div>
              )}
              {inDesktop && !mobile ? null : (
                <div
                  className={cn("px-2 pb-1.5", !mobile && "easel-desktop-hide")}
                  data-tour="search"
                >
                  <button
                    type="button"
                    onClick={onOpenSearch}
                    className="easel-sidebar-search easel-press"
                  >
                    <Search size={15} className="shrink-0" />
                    <span className="min-w-0 flex-1 truncate text-left">Search</span>
                    {mobile ? null : <kbd>{formatCombo("mod+k")}</kbd>}
                  </button>
                </div>
              )}
              <LayoutTabs
                presets={
                  chatOn ? prefs.presets : prefs.presets.filter((p) => p.id !== CHAT_PRESET_ID)
                }
                activeId={preset.id}
                onSelect={(activePresetId) => {
                  setPickedInChat(true);
                  updatePrefs({ activePresetId });
                  // The Home tab is also the way home.
                  if (activePresetId === DEFAULT_PRESET_ID) router.push(homePath);
                }}
                onNew={newLayout}
                onEdit={(activePresetId) => {
                  setPickedInChat(true);
                  updatePrefs({ activePresetId });
                  setEditing(true);
                }}
                onDuplicate={duplicateLayout}
                onDelete={deleteLayout}
              />
            </div>

            <div
              ref={scrollRef}
              className="easel-sidebar-list easel-scroll easel-scroll-hover flex flex-1 flex-col overflow-y-auto px-2 pt-1.5"
            >
              {editing ? (
                <LayoutEditor
                  preset={preset}
                  teamspaces={data.teamspaces}
                  customSections={prefs.customSections}
                  known={known}
                  available={available}
                />
              ) : (
                <>
                  {bodyGroups.map((group) =>
                    group.kind === "nav" ? (
                      <div
                        key={group.ids.join()}
                        className="easel-sidebar-navgroup flex flex-col gap-px"
                      >
                        {group.ids.map(renderItem)}
                      </div>
                    ) : (
                      renderItem(group.ids[0]!)
                    ),
                  )}
                  {groups.length ? null : (
                    <div className="px-2 py-6 text-center text-[12px] text-[var(--text-tertiary)]">
                      This layout is empty.{" "}
                      <button
                        type="button"
                        className="underline decoration-[var(--border-strong)] underline-offset-2 hover:text-[var(--text-secondary)]"
                        onClick={() => setEditing(true)}
                      >
                        Edit layout
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="easel-sidebar-dock shrink-0 px-2 pb-2">
              {editing ? (
                <Button variant="primary" className="w-full" onClick={() => setEditing(false)}>
                  Done
                </Button>
              ) : (
                <>
                  <GettingStarted
                    initial={tree.onboarding}
                    onCloseDrawer={mobile ? onMobileClose : undefined}
                  />
                  <div className="easel-sidebar-foot flex flex-col gap-px">
                    {footRows.map(renderItem)}
                    <div className="flex items-center gap-1 pt-1">
                      <WorkspaceContextMenu>
                        <div className="flex min-w-0 flex-1">
                          <AccountMenu mobile={mobile} side="top" />
                        </div>
                      </WorkspaceContextMenu>
                      {guest ? null : <QuickStatus />}
                      {moreButton}
                    </div>
                  </div>
                </>
              )}
            </div>

            {mobile ? null : (
              <div
                onPointerDown={startResize}
                onDoubleClick={resetWidth}
                onKeyDown={(e) => {
                  if (e.key === "ArrowLeft") commitWidth(widthRef.current - 16);
                  if (e.key === "ArrowRight") commitWidth(widthRef.current + 16);
                }}
                className="group absolute right-0 top-0 h-full w-2 translate-x-1 cursor-col-resize"
                // Easel Desktop widens the sidebar's view while it's dragged (./desktop-sidebar).
                data-desktop-overlay={resizing || undefined}
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize sidebar"
                aria-valuenow={width}
                aria-valuemin={MIN_WIDTH}
                aria-valuemax={MAX_WIDTH}
                tabIndex={0}
              >
                <span className="easel-sidebar-resize-line" />
              </div>
            )}
            <TemplatesHost />
            <DatabaseTemplatesHost />
            <MoveToHost />
            <SidebarSectionDialogs
              onCreateSection={(name) => {
                const id = newId();
                // Made in the layout on screen (the Chat layout while on chat screens).
                updatePrefs((prev) => addCustomSection(prev, id, name, viewPrefs.activePresetId));
                return id;
              }}
              onDeleteSection={(id) => updatePrefs((prev) => removeCustomSection(prev, id))}
            />
            <TeamspaceDialogsHost
              pagesFor={(id) => data.teamspaces.find((ts) => ts.id === id)?.pages ?? []}
              onChanged={refresh}
            />
          </aside>
          {mobile || !inboxMounted ? null : (
            <ErrorBoundary
              label="Inbox"
              resetKey={inboxOpen}
              fallback={() => <InboxCrash onClose={closeInbox} />}
            >
              <InboxPanel
                open={inboxOpen}
                onClose={closeInbox}
                triggerRef={inboxButtonRef}
                floating={!mobile && ((floating && !collapsed) || (collapsed && peeking))}
              />
            </ErrorBoundary>
          )}
        </ActivePathContext.Provider>
      </ChatSidebarProvider>
    </SidebarDndProvider>
  );
});

function InboxCrash({ onClose }: { onClose: () => void }) {
  const { toast } = useToast();
  useEffect(() => {
    toast("Couldn’t open the Inbox. Try again.", { tone: "error" });
    onClose();
  }, []);
  return null;
}

/**
 * The "+" on a section, teamspace or page row. Like Notion it makes a page in one click; a
 * database, base or template is in the row's "…" and right-click menus.
 */
function AddMenu({
  onCreatePage,
  label,
  shortcut,
  className,
  children,
}: {
  onCreatePage: () => void;
  onCreateDatabase?: () => void;
  onCreateBase?: () => void;
  onCreateFromTemplate?: () => void;
  label: string;
  /** Shown in the tooltip, e.g. the new-page shortcut on Private's "+". */
  shortcut?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Tooltip label={label} shortcut={shortcut}>
      <button
        type="button"
        data-no-drag
        draggable={false}
        className={className}
        aria-label={label}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onCreatePage();
        }}
      >
        {children}
      </button>
    </Tooltip>
  );
}

function NavBody({
  icon,
  label,
  hint,
  badge,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  badge?: number;
}) {
  return (
    <>
      <span className="flex h-5 w-5 shrink-0 items-center justify-center">{icon}</span>
      <span className="min-w-0 flex-1 truncate" title={label}>
        {label}
      </span>
      {badge ? (
        <span className="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-[var(--danger-fill)] px-1 text-[11px] font-semibold leading-none tabular-nums text-white">
          {badge > 99 ? "99+" : badge}
        </span>
      ) : hint ? (
        <kbd
          suppressHydrationWarning
          className="shrink-0 pr-1 font-sans text-[12px] text-[var(--text-tertiary)] opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 [@media(pointer:coarse)]:hidden"
        >
          {hint}
        </kbd>
      ) : null}
    </>
  );
}

function NavButton({
  icon,
  label,
  hint,
  onClick,
  active,
  badge,
  expanded,
  controls,
  buttonRef,
  onIntent,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  onClick: () => void;
  active?: boolean;
  badge?: number;
  expanded?: boolean;
  controls?: string;
  buttonRef?: React.Ref<HTMLButtonElement>;
  onIntent?: () => void;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onClick}
      onPointerEnter={onIntent}
      onFocus={onIntent}
      className={cn("group", navRowClass(active))}
      aria-label={badge ? `${label} (${badge} unread)` : undefined}
      aria-haspopup={expanded === undefined ? undefined : "dialog"}
      aria-expanded={expanded}
      aria-controls={expanded ? controls : undefined}
    >
      <NavBody icon={icon} label={label} hint={hint} badge={badge} />
    </button>
  );
}

function NavLink({
  icon,
  label,
  href,
  active,
  badge,
  noContextMenu,
}: {
  icon: React.ReactNode;
  label: string;
  href: string;
  active: boolean;
  badge?: number;
  noContextMenu?: boolean;
}) {
  const prefetch = usePrefetchOnIntent(href);
  const store = useContext(ActivePathContext);
  const pathname = usePathname();
  // The highlight moves on the click, like the page rows': while a navigation is on its way
  // (the store is ahead of the address), only the row it is heading to is lit.
  const heading = useSyncExternalStore(
    store.subscribe,
    () => store.path,
    () => store.path,
  );
  const lit = heading === pathname ? active : heading === href;
  const link = (
    <Link
      href={href}
      prefetch={false}
      {...prefetch}
      onClick={(e) => {
        if (!isPlainClick(e) || store.path === href) return;
        store.path = href;
        store.notify();
      }}
      aria-current={lit ? "page" : undefined}
      className={cn("group", navRowClass(lit))}
    >
      <NavBody icon={icon} label={label} badge={badge} />
    </Link>
  );
  return noContextMenu ? link : <LinkContextMenu href={href}>{link}</LinkContextMenu>;
}

/** Makes a row in a database (blank, or from a template) and hands back its id. */
function useCreateRow(
  databaseId: string,
  templateId: string | null,
  onOpen: (rowId: string) => void,
  toast: ReturnType<typeof useToast>["toast"],
) {
  const [busy, setBusy] = useState(false);
  const create = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiPost<{ row: { id: string } }>(`/api/databases/${databaseId}/rows`, {
        values: {},
        templateId: templateId ?? undefined,
      });
      onOpen(res.row.id);
    } catch (e) {
      toast((e as Error).message || "Could not create the page", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return { busy, create };
}

function CreateRowButton({
  label,
  busy,
  onClick,
}: {
  label: string;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="flex h-full min-w-0 flex-1 items-center gap-1.5 px-1 text-left disabled:opacity-60"
    >
      <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-tertiary)]">
        <Plus size={15} />
      </span>
      <span className="truncate text-[14px]" title={label}>
        {label}
      </span>
    </button>
  );
}

function ShortcutRow({
  shortcut,
  workspaceId,
  onOpen,
  toast,
}: {
  shortcut: Shortcut;
  workspaceId: string;
  onOpen: (rowId: string) => void;
  toast: ReturnType<typeof useToast>["toast"];
}) {
  const { busy, create } = useCreateRow(shortcut.databaseId, shortcut.templateId, onOpen, toast);
  return (
    <div
      className={cn(
        rowClass,
        "group pr-1 text-[var(--sidebar-text)] hover:bg-[var(--sidebar-hover)]",
      )}
    >
      <CreateRowButton label={shortcutLabel(shortcut)} busy={busy} onClick={() => void create()} />
      <button
        type="button"
        aria-label={`Remove ${shortcut.label} from sidebar`}
        onClick={() => removeShortcut(workspaceId, shortcut.id)}
        className={addButtonClass}
      >
        <X size={14} />
      </button>
    </div>
  );
}

/** A layout's "New …" shortcut for a database: one click adds a blank row and opens it. */
function RowShortcut({
  databaseId,
  known,
  onOpen,
  toast,
}: {
  databaseId: string;
  known: (id: string) => SidebarNode | null;
  onOpen: (rowId: string) => void;
  toast: ReturnType<typeof useToast>["toast"];
}) {
  const info = usePageInfo([databaseId], known)(databaseId);
  const { busy, create } = useCreateRow(databaseId, null, onOpen, toast);
  return (
    <div className={cn(rowClass, "text-[var(--sidebar-text)] hover:bg-[var(--sidebar-hover)]")}>
      <CreateRowButton
        label={info ? `New ${singularLabel(info.title || "page")}` : "New row"}
        busy={busy}
        onClick={() => void create()}
      />
    </div>
  );
}

/** A page added to a layout as a shortcut: a row that opens it, titled as the page is now. */
function PageShortcut({
  pageId,
  known,
}: {
  pageId: string;
  known: (id: string) => SidebarNode | null;
}) {
  const info = usePageInfo([pageId], known)(pageId);
  const node: SidebarNode = known(pageId) ?? {
    id: pageId,
    title: info?.title ?? "",
    icon: info?.icon ?? null,
    kind: info?.kind ?? "page",
    hasChildren: false,
    parentId: null,
    parentType: "page",
    sortIndex: 0,
  };
  return <RecentRow node={node} />;
}

const RecentRow = memo(function RecentRow({ node }: { node: SidebarNode }) {
  const active = useIsActive(node.id);
  const navigate = useNavigateTo();
  const prefetch = usePrefetchOnIntent(`/${node.id}`, node.kind);
  return (
    <PageContextMenu
      page={{
        id: node.id,
        title: node.title,
        icon: node.icon,
        kind: node.kind,
        parentId: node.parentId,
      }}
      open={false}
    >
      <Link
        href={`/${node.id}`}
        prefetch={false}
        {...prefetch}
        onClick={(e) => navigate(e, node)}
        aria-current={active ? "page" : undefined}
        className={cn(
          rowClass,
          "gap-1.5 px-1",
          // The tree and Favorites mark where you are; Recents is a way back, so the page you
          // are on only reads as current here instead of lighting a third row.
          "hover:bg-[var(--sidebar-hover)] data-[state=open]:bg-[var(--sidebar-hover)]",
          active ? "text-[var(--text-primary)]" : "text-[var(--sidebar-text)]",
        )}
      >
        <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-tertiary)]">
          <PageIcon icon={node.icon} size={15} kind={node.kind} />
        </span>
        <PageTitle title={node.title} firstLine={node.firstLine} className="truncate text-[14px]" />
      </Link>
    </PageContextMenu>
  );
});

function SidebarRow({
  icon,
  label,
  onClick,
  muted,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  muted?: boolean;
}) {
  return (
    <button
      type="button"
      className={cn(
        rowClass,
        "w-full cursor-pointer select-none gap-1.5 px-1 text-[14px] hover:bg-[var(--sidebar-hover)]",
        muted ? "text-[var(--text-secondary)]" : "text-[var(--sidebar-text)]",
      )}
      onClick={onClick}
    >
      <span className="flex h-5 w-5 shrink-0 items-center justify-center">{icon}</span>
      <span className="flex-1 truncate text-left" title={label}>
        {label}
      </span>
    </button>
  );
}

const openSidebarSettings = () =>
  window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: "sidebar" }));

function hideSidebarItem(id: SidebarItemId) {
  updateSidebarPrefs((prev) => ({
    presets: prev.presets.map((p) =>
      p.id === prev.activePresetId ? { ...p, items: removeItem(p.items, id) } : p,
    ),
  }));
}

/** Sections whose rows are not pages, so "expand all pages" means nothing there. */
const flatSection = (id: string) =>
  id === "recents" || id === "channels" || id === "direct-messages" || id.startsWith("section:");

/**
 * Easel Chat's rooms in the sidebar: channels, or DMs and groups. Unread rooms read bold, a
 * mention count shows like Inbox's. Hidden conversations come back on their own when something
 * new arrives in them.
 */
function ChatSection({
  kind,
  defaultOpen,
  showCounts,
}: {
  kind: "channels" | "direct-messages";
  defaultOpen: boolean;
  showCounts: boolean;
}) {
  const chat = useOptionalChat();
  const channelCount = useChannelCount();
  const conversationCount = useConversationCount();
  if (!chat?.enabled) return null;
  const channels = kind === "channels";
  const count = channels ? channelCount : conversationCount;
  return (
    <Section
      id={kind}
      title={channels ? "Channels" : "Direct messages"}
      defaultOpen={defaultOpen}
      count={showCounts ? count : undefined}
      chatDrop={kind}
      onAdd={() => openChatDialog(channels ? "channel" : "message")}
      addLabel={channels ? "New channel" : "New message"}
      extraEntries={[
        channels
          ? {
              type: "item",
              label: "Browse channels",
              icon: <Hash size={15} />,
              onSelect: () => openChatDialog("browse"),
            }
          : {
              type: "item",
              label: "New message",
              icon: <MessageSquarePlus size={15} />,
              onSelect: () => openChatDialog("message"),
            },
        channels &&
          chat.canManageCategories && {
            type: "item",
            label: "Manage categories",
            icon: <Tag size={15} />,
            onSelect: () => openChatDialog("categories"),
          },
        newSectionEntry,
      ]}
    >
      {channels ? <ChannelRows /> : <ConversationRows />}
      {channels ? (
        <SidebarRow
          icon={<Plus size={15} />}
          label="Browse channels"
          muted
          onClick={() => openChatDialog("browse")}
        />
      ) : !count ? (
        <SidebarRow
          icon={<MessageSquarePlus size={15} />}
          label="New message"
          muted
          onClick={() => openChatDialog("message")}
        />
      ) : null}
    </Section>
  );
}

/**
 * A section of the person's own: conversations put there and page shortcuts, in their order.
 * Dropping a conversation on its heading moves it in.
 */
function CustomSectionView({
  section,
  known,
  defaultOpen,
}: {
  section: CustomSection;
  known: (id: string) => SidebarNode | null;
  defaultOpen: boolean;
}) {
  const key = `section:${section.id}` as const;
  return (
    <Section
      id={key}
      title={section.name}
      defaultOpen={defaultOpen}
      chatDrop={key}
      onAdd={() => openAddToSection(section)}
      addLabel={`Add to ${section.name}`}
      extraEntries={customSectionEntries(section)}
    >
      <CustomSectionRows
        section={section}
        renderPage={(pageId) => <PageShortcut pageId={pageId} known={known} />}
      />
    </Section>
  );
}

function Section({
  id,
  title,
  children,
  container,
  count,
  defaultOpen = true,
  onCreatePage,
  onCreateDatabase,
  extraEntries,
  onAdd,
  addLabel,
  chatDrop,
}: {
  id: SidebarSectionId | "shortcuts" | `teamspace:${string}` | `section:${string}`;
  title: string;
  children: React.ReactNode;
  container?: Container;
  count?: number;
  defaultOpen?: boolean;
  onCreatePage?: () => void;
  onCreateDatabase?: () => void;
  extraEntries?: MenuInput[];
  onAdd?: () => void;
  addLabel?: string;
  /** Conversations dragged onto the heading are put in this section (its placement key). */
  chatDrop?: string;
}) {
  const [open, setOpen, animate] = useDisclosure(`section:${id}`, defaultOpen);
  const { draggingId, overId, zone, hover, leave, drop } = useSidebarDnd();
  const chatTarget = useChatDrop(chatDrop ?? "", () => setOpen(true));
  const headerId = `section:${title}`;
  const active = overId === headerId;
  const fromTemplate =
    container && container.parentType !== "database"
      ? () =>
          openTemplates({
            parentType: container.parentType as "teamspace" | "workspace_private",
            parentId: container.parentId,
          })
      : undefined;
  const entries: MenuInput[] = [
    onCreatePage && {
      type: "item",
      label: "New page",
      icon: <FileText size={15} />,
      shortcut: container?.parentType === "workspace_private" ? NEW_PAGE_COMBO : undefined,
      onSelect: onCreatePage,
    },
    onCreateDatabase && {
      type: "item",
      label: "New database",
      icon: <Database size={15} />,
      onSelect: onCreateDatabase,
    },
    onCreateDatabase &&
      container &&
      container.parentType !== "database" && {
        type: "item",
        label: "New base",
        icon: <Grid3X3 size={15} />,
        onSelect: () => requestBase(container),
      },
    fromTemplate && {
      type: "item",
      label: "New from template",
      icon: <LayoutTemplate size={15} />,
      onSelect: fromTemplate,
    },
    ...(extraEntries ?? []),
    { type: "separator" },
    {
      type: "item",
      label: open ? `Collapse ${title}` : `Expand ${title}`,
      icon: open ? <ChevronDown size={15} /> : <ChevronRight size={15} />,
      onSelect: () => setOpen((v) => !v),
    },
    !flatSection(id) && {
      type: "item",
      label: "Expand all pages",
      icon: <ChevronsUpDown size={15} />,
      onSelect: () => {
        setOpen(true);
        toggleAll(id, true);
      },
    },
    !flatSection(id) && {
      type: "item",
      label: "Collapse all pages",
      icon: <ChevronsDownUp size={15} />,
      onSelect: () => toggleAll(id, false),
    },
    { type: "separator" },
    id !== "shortcuts" && {
      type: "item",
      label: "Hide section",
      icon: <EyeOff size={15} />,
      onSelect: () => hideSidebarItem(id),
    },
    {
      type: "item",
      label: "Customize sidebar",
      icon: <Settings2 size={15} />,
      onSelect: openSidebarSettings,
    },
  ];

  return (
    <SectionContext.Provider value={id}>
      <div className="easel-sidebar-section">
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              className={cn(
                "group easel-hover flex h-[26px] items-center gap-0.5 rounded-[6px] pl-2 pr-1 hover:bg-[var(--sidebar-hover)] data-[state=open]:bg-[var(--sidebar-hover)]",
                insideClass(active, zone),
                chatTarget.over && "is-chat-drop",
              )}
              onDragOver={(e) => {
                if (chatDrop) chatTarget.handlers.onDragOver(e);
                if (e.defaultPrevented || !container || !draggingId) return;
                e.preventDefault();
                hover(headerId, "inside");
              }}
              onDragLeave={() => {
                chatTarget.handlers.onDragLeave();
                leave(headerId);
              }}
              onDrop={
                container || chatDrop
                  ? (e) => {
                      if (chatDrop) chatTarget.handlers.onDrop(e);
                      if (e.defaultPrevented || !container) return;
                      e.preventDefault();
                      setOpen(true);
                      void drop({ ...container, index: 0 });
                    }
                  : undefined
              }
            >
              <button
                type="button"
                className="flex h-full min-w-0 flex-1 items-center gap-1 rounded-[4px] text-left focus-visible:outline-offset-[-2px]"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
              >
                <span className="truncate text-[12px] font-medium text-[var(--text-secondary)] transition-colors group-hover:text-[var(--sidebar-text)]">
                  {title}
                </span>
                <ChevronDown
                  size={12}
                  aria-hidden
                  className={cn(
                    "shrink-0 text-[var(--text-tertiary)] opacity-0 transition-[transform,opacity] duration-(--dur-collapse) ease-(--ease-out) group-focus-within:opacity-100 group-hover:opacity-100",
                    !open && "-rotate-90",
                  )}
                />
                {count !== undefined ? (
                  <span className="ml-auto pr-1 text-[12px] tabular-nums text-[var(--text-tertiary)] transition-opacity group-hover:opacity-0 group-focus-within:opacity-0">
                    {count}
                  </span>
                ) : null}
              </button>
              <Menu>
                <MenuTrigger asChild>
                  <button type="button" className={addButtonClass} aria-label={`${title} options`}>
                    <MoreHorizontal size={14} />
                  </button>
                </MenuTrigger>
                <MenuContent className="w-[230px]">
                  <MenuEntries entries={entries} />
                </MenuContent>
              </Menu>
              {onAdd ? (
                <Tooltip label={addLabel ?? `Add to ${title}`}>
                  <button
                    type="button"
                    className={addButtonClass}
                    aria-label={addLabel ?? `Add to ${title}`}
                    onClick={onAdd}
                  >
                    <Plus size={14} />
                  </button>
                </Tooltip>
              ) : onCreatePage && onCreateDatabase ? (
                <AddMenu
                  label={`New page in ${title}`}
                  shortcut={id === "private" ? NEW_PAGE_COMBO : undefined}
                  onCreatePage={onCreatePage}
                  onCreateDatabase={onCreateDatabase}
                  onCreateBase={
                    container && container.parentType !== "database"
                      ? () => requestBase(container)
                      : undefined
                  }
                  onCreateFromTemplate={fromTemplate}
                  className={addButtonClass}
                >
                  <Plus size={14} />
                </AddMenu>
              ) : null}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuEntries entries={entries} />
          </ContextMenuContent>
        </ContextMenu>
        <div className={collapseClass(open, animate)} inert={!open}>
          <div className="overflow-hidden">
            <div className="mt-px flex flex-col gap-px">{children}</div>
          </div>
        </div>
      </div>
    </SectionContext.Provider>
  );
}

type TeamspaceDrag = {
  dragging: string | null;
  over: { id: string; zone: "before" | "after" } | null;
  begin: (id: string) => void;
  hover: (id: string, zone: "before" | "after") => void;
  drop: (id: string) => void;
  end: () => void;
};

const TEAMSPACE_DRAG_TYPE = "application/x-easel-teamspace";

function TeamspacesSection({
  teamspaces,
  hidden,
  order,
  showCounts,
  defaultOpen,
  onReorder,
  onHide,
  onCreatePage,
  onCreateDatabase,
  onRefresh,
  toast,
}: {
  teamspaces: Teamspace[];
  hidden: string[];
  order: string[];
  showCounts: boolean;
  defaultOpen: boolean;
  onReorder: (order: string[]) => void;
  onHide: (id: string) => void;
  onCreatePage: (container: Container) => void;
  onCreateDatabase: (container: Container) => void;
  onRefresh: () => Promise<void>;
  toast: Notify;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<TeamspaceDrag["over"]>(null);
  const all = useMemo(() => orderTeamspaces(teamspaces, order), [teamspaces, order]);
  const shown = useMemo(() => {
    const hide = new Set(hidden);
    return all.filter((ts) => !hide.has(ts.id));
  }, [all, hidden]);
  const hiddenCount = all.length - shown.length;

  const overRef = useRef(over);
  overRef.current = over;
  const drag: TeamspaceDrag = {
    dragging,
    over,
    begin: (id) => {
      setDragging(id);
      setOver(null);
    },
    hover: (id, zone) =>
      setOver((prev) => (prev?.id === id && prev.zone === zone ? prev : { id, zone })),
    drop: (targetId) => {
      const zone = overRef.current?.zone ?? "before";
      const moving = dragging;
      setDragging(null);
      setOver(null);
      if (!moving || moving === targetId) return;
      const ids = all.map((ts) => ts.id);
      const rest = ids.filter((id) => id !== moving);
      const at = rest.indexOf(targetId) + (zone === "after" ? 1 : 0);
      const next = moveId(ids, moving, at);
      if (next.join() !== ids.join()) onReorder(next);
    },
    end: () => {
      setDragging(null);
      setOver(null);
    },
  };

  return (
    <Section
      id="teamspaces"
      title="Teamspaces"
      count={showCounts ? shown.length : undefined}
      defaultOpen={defaultOpen}
      onAdd={openCreateTeamspace}
      addLabel="New teamspace"
      extraEntries={[
        {
          type: "item",
          label: "New teamspace",
          icon: <Plus size={15} />,
          onSelect: openCreateTeamspace,
        },
        {
          type: "item",
          label: "Browse teamspaces",
          icon: <LayoutGrid size={15} />,
          onSelect: openTeamspaceBrowser,
        },
      ]}
    >
      {shown.map((ts) => (
        <TeamspaceRow
          key={ts.id}
          ts={ts}
          showCounts={showCounts}
          drag={drag}
          onHide={onHide}
          onCreatePage={onCreatePage}
          onCreateDatabase={onCreateDatabase}
          onRefresh={onRefresh}
          toast={toast}
        />
      ))}
      {shown.length === 0 || hiddenCount > 0 ? (
        <SidebarRow
          icon={<LayoutGrid size={15} />}
          label={
            shown.length === 0
              ? "Browse teamspaces"
              : `${hiddenCount} hidden teamspace${hiddenCount === 1 ? "" : "s"}`
          }
          muted
          onClick={openTeamspaceBrowser}
        />
      ) : null}
    </Section>
  );
}

const accessLabel = (access: string) =>
  access === "private" ? "Private" : access === "closed" ? "Closed" : "Open";

function useIsActivePath(path: string) {
  const store = useContext(ActivePathContext);
  const read = () => store.path === path;
  return useSyncExternalStore(store.subscribe, read, read);
}

function TeamspaceRow({
  ts,
  showCounts,
  drag,
  onHide,
  onCreatePage,
  onCreateDatabase,
  onRefresh,
  toast,
}: {
  ts: Teamspace;
  showCounts: boolean;
  drag: TeamspaceDrag;
  onHide: (id: string) => void;
  onCreatePage: (container: Container) => void;
  onCreateDatabase: (container: Container) => void;
  onRefresh: () => Promise<void>;
  toast: Notify;
}) {
  const { workspace } = useWorkspace();
  const [open, setOpen, animate] = useDisclosure(`teamspace:${ts.id}`);
  const { draggingId, overId, zone, hover, leave, drop } = useSidebarDnd();
  const rowRef = useRef<HTMLDivElement | null>(null);
  const headerId = `teamspace:${ts.id}`;
  const isOver = overId === headerId;
  const container: Container = { parentType: "teamspace", parentId: ts.id };
  const section = `teamspaces:${ts.id}`;
  const chatTarget = useChatDrop(`teamspace:${ts.id}`, () => setOpen(true));
  const href = teamspaceHref(workspace.slug, ts);
  const active = useIsActivePath(href);
  const prefetch = usePrefetchOnIntent(href);
  const tsOver = drag.over?.id === ts.id && drag.dragging !== ts.id ? drag.over.zone : null;
  useToggleAll(section, setOpen);
  const spring = useSpringOpen(
    () => setOpen(true),
    () => setOpen(false),
  );

  const menu = (variant: "context" | "dropdown") => (
    <TeamspaceMenuBody
      variant={variant}
      ts={ts}
      onCreatePage={() => onCreatePage(container)}
      onCreateDatabase={() => onCreateDatabase(container)}
      open={open}
      onToggle={() => setOpen((v) => !v)}
      onExpandAll={() => {
        setOpen(true);
        toggleAll(section, true);
      }}
      onCollapseAll={() => toggleAll(section, false)}
      onHide={() => onHide(ts.id)}
      onRefresh={onRefresh}
      toast={toast}
    />
  );

  const locked = ts.access !== "open";
  const members = `${ts.memberCount} member${ts.memberCount === 1 ? "" : "s"}`;

  return (
    <SectionContext.Provider value={section}>
      <div ref={spring.wrapperRef}>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              ref={rowRef}
              draggable
              onDragStart={(e) => {
                if ((e.target as HTMLElement).closest?.("[data-no-drag]")) {
                  e.preventDefault();
                  return;
                }
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData(TEAMSPACE_DRAG_TYPE, ts.id);
                drag.begin(ts.id);
              }}
              onDragEnd={drag.end}
              onDragOver={(e) => {
                chatTarget.handlers.onDragOver(e);
                if (e.defaultPrevented) {
                  spring.arm(!open);
                  return;
                }
                if (drag.dragging) {
                  if (drag.dragging === ts.id || !rowRef.current) return;
                  e.preventDefault();
                  const zoneHere = zoneFromEvent(e, rowRef.current, false);
                  drag.hover(ts.id, zoneHere === "after" ? "after" : "before");
                  return;
                }
                if (!draggingId) return;
                e.preventDefault();
                hover(headerId, "inside");
                spring.arm(!open);
              }}
              onDragLeave={(e) => {
                chatTarget.handlers.onDragLeave();
                leave(headerId);
                if (leftElement(e, rowRef.current)) spring.cancel();
              }}
              onDrop={(e) => {
                chatTarget.handlers.onDrop(e);
                spring.cancel();
                if (e.defaultPrevented) return;
                e.preventDefault();
                if (drag.dragging) {
                  drag.drop(ts.id);
                  return;
                }
                if (!draggingId) return;
                setOpen(true);
                void drop({ ...container, index: 0 });
              }}
              aria-current={active ? "page" : undefined}
              className={cn(
                "group pr-1",
                rowClass,
                active
                  ? "bg-[var(--sidebar-active)]"
                  : "hover:bg-[var(--sidebar-hover)] data-[state=open]:bg-[var(--sidebar-hover)]",
                drag.dragging === ts.id && "opacity-40",
                insideClass(isOver, zone),
                chatTarget.over && "is-chat-drop",
              )}
              style={{ paddingLeft: INDENT_BASE }}
            >
              <DropIndicator active={!!tsOver} zone={tsOver} indent={INDENT_BASE} />
              <button
                type="button"
                data-no-drag
                draggable={false}
                className="group/toggle easel-hover flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)]"
                onClick={() => setOpen((v) => !v)}
                aria-label={open ? `Collapse ${ts.name}` : `Expand ${ts.name}`}
                aria-expanded={open}
              >
                <span className="flex items-center justify-center group-hover:hidden group-focus-visible/toggle:hidden [@media(pointer:coarse)]:!flex">
                  <TeamspaceTile name={ts.name} icon={ts.icon} color={ts.color} size={20} />
                </span>
                <span className="hidden items-center justify-center group-hover:flex group-focus-visible/toggle:flex [@media(pointer:coarse)]:!hidden">
                  <span className="easel-chevron flex" data-open={open}>
                    <ChevronRight size={14} />
                  </span>
                </span>
              </button>
              <Link
                href={href}
                draggable={false}
                prefetch={false}
                {...prefetch}
                className={cn(
                  "ml-1.5 flex min-w-0 flex-1 items-center gap-1 self-stretch",
                  active ? "text-[var(--text-primary)]" : "text-[var(--sidebar-text)]",
                )}
              >
                <span className="truncate text-[14px] font-medium" title={ts.name}>
                  {ts.name}
                </span>
                {locked ? (
                  <Tooltip label={`${accessLabel(ts.access)} teamspace · ${members}`}>
                    <span
                      className="flex shrink-0 text-[var(--text-tertiary)]"
                      aria-label={accessLabel(ts.access)}
                    >
                      <Lock size={12} />
                    </span>
                  </Tooltip>
                ) : null}
              </Link>
              {showCounts && ts.pages.length ? (
                <span className="shrink-0 px-1 text-[12px] tabular-nums text-[var(--text-tertiary)] transition-opacity group-hover:opacity-0 group-focus-within:opacity-0">
                  {ts.pages.length}
                </span>
              ) : null}
              <Menu>
                <MenuTrigger asChild>
                  <button
                    type="button"
                    data-no-drag
                    draggable={false}
                    className={addButtonClass}
                    aria-label={`${ts.name} options`}
                  >
                    <MoreHorizontal size={14} />
                  </button>
                </MenuTrigger>
                <MenuContent className="w-[240px]">{menu("dropdown")}</MenuContent>
              </Menu>
              <AddMenu
                label={`New page in ${ts.name}`}
                onCreatePage={() => onCreatePage(container)}
                onCreateDatabase={() => onCreateDatabase(container)}
                onCreateBase={() => requestBase(container)}
                onCreateFromTemplate={() =>
                  openTemplates({ parentType: "teamspace", parentId: ts.id })
                }
                className={addButtonClass}
              >
                <Plus size={14} />
              </AddMenu>
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent>{menu("context")}</ContextMenuContent>
        </ContextMenu>
        <div className={collapseClass(open, animate)} inert={!open}>
          <div className="overflow-hidden">
            <div
              className="easel-sidebar-children mt-px flex flex-col gap-px"
              style={guideStyle(INDENT_BASE)}
            >
              <PlacedChatRows section={`teamspace:${ts.id}`} indent={INDENT_BASE + INDENT_STEP} />
              {ts.pages.length ? (
                <TreeList
                  nodes={ts.pages}
                  depth={1}
                  parentType="teamspace"
                  parentId={ts.id}
                  onRefresh={onRefresh}
                  toast={toast}
                />
              ) : (
                <EmptyChildren indent={INDENT_BASE + INDENT_STEP} />
              )}
            </div>
          </div>
        </div>
      </div>
    </SectionContext.Provider>
  );
}

/** Where an indent guide sits: under the centre of the parent row's icon. */
const guideStyle = (indent: number) => ({ "--guide-x": `${indent + 10}px` }) as React.CSSProperties;

function EmptyChildren({
  indent,
  label = "No pages inside",
  loading,
}: {
  indent: number;
  label?: string;
  /** Waits a beat before showing, so a quick load never flashes "Loading…". */
  loading?: boolean;
}) {
  return (
    <div
      style={{ paddingLeft: indent + 26 }}
      className={cn(
        "easel-sidebar-empty flex items-center text-[13px] text-[var(--text-tertiary)]",
        loading && "easel-sidebar-loading",
      )}
    >
      {label}
    </div>
  );
}

function TeamspaceMenuBody({
  variant,
  ts,
  onCreatePage,
  onCreateDatabase,
  open,
  onToggle,
  onExpandAll,
  onCollapseAll,
  onHide,
  onRefresh,
  toast,
}: {
  variant: "context" | "dropdown";
  ts: Teamspace;
  onCreatePage: () => void;
  onCreateDatabase: () => void;
  open: boolean;
  onToggle: () => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onHide: () => void;
  onRefresh: () => Promise<void>;
  toast: Notify;
}) {
  const { workspace } = useWorkspace();
  const links = useLinkActions();
  const router = useRouter();
  const member = !!ts.role;

  // Same as everywhere else: at once with Undo when you could come straight back, else asks.
  const leaveTeamspace = useLeaveTeamspace();
  const leave = () => leaveTeamspace(ts, onRefresh);

  const entries: MenuInput[] = [
    {
      type: "label",
      label: `${accessLabel(ts.access)} · ${ts.memberCount} member${ts.memberCount === 1 ? "" : "s"}`,
    },
    { type: "item", label: "New page", icon: <FileText size={15} />, onSelect: onCreatePage },
    {
      type: "item",
      label: "New database",
      icon: <Database size={15} />,
      onSelect: onCreateDatabase,
    },
    {
      type: "item",
      label: "New base",
      icon: <Grid3X3 size={15} />,
      onSelect: () => requestBase({ parentType: "teamspace", parentId: ts.id }),
    },
    {
      type: "item",
      label: "New from template",
      icon: <LayoutTemplate size={15} />,
      onSelect: () => openTemplates({ parentType: "teamspace", parentId: ts.id }),
    },
    {
      type: "item",
      label: `Search in ${ts.name}`,
      icon: <Search size={15} />,
      onSelect: () =>
        router.push(
          `${workspacePath(workspace.slug, "search")}${searchQueryString({ ...EMPTY_SEARCH, teamspaceId: ts.id })}`,
        ),
    },
    { type: "separator" },
    {
      type: "item",
      label: "Teamspace settings",
      icon: <Settings size={15} />,
      onSelect: () => openTeamspaceSettings(ts.id),
    },
    ts.canManage && {
      type: "item",
      label: "Add members",
      icon: <UserPlus size={15} />,
      onSelect: () => openTeamspaceSettings(ts.id, "members"),
    },
    {
      type: "item",
      label: "Copy link",
      icon: <Link2 size={15} />,
      onSelect: () => void links.copyLink(workspacePath(workspace.slug, `teamspaces/${ts.id}`)),
    },
    { type: "separator" },
    {
      type: "item",
      label: open ? "Collapse teamspace" : "Expand teamspace",
      icon: open ? <ChevronDown size={15} /> : <ChevronRight size={15} />,
      onSelect: onToggle,
    },
    {
      type: "item",
      label: "Expand all pages",
      icon: <ChevronsUpDown size={15} />,
      onSelect: onExpandAll,
    },
    {
      type: "item",
      label: "Collapse all pages",
      icon: <ChevronsDownUp size={15} />,
      onSelect: onCollapseAll,
    },
    { type: "separator" },
    {
      type: "item",
      label: "Hide from sidebar",
      icon: <EyeOff size={15} />,
      onSelect: onHide,
    },
    member && {
      type: "item",
      label: "Leave teamspace",
      icon: <LogOut size={15} />,
      danger: true,
      onSelect: () => void leave(),
    },
  ];

  return variant === "dropdown" ? (
    <MenuEntries entries={entries} />
  ) : (
    <ContextMenuEntries entries={entries} />
  );
}

const TreeList = memo(function TreeList({
  nodes,
  depth,
  parentType,
  parentId = null,
  onRefresh,
  toast,
}: {
  nodes: SidebarNode[];
  depth: number;
  parentType?: Container["parentType"];
  parentId?: string | null;
  onRefresh: () => Promise<void>;
  toast: Notify;
}) {
  const views = nodes.filter((n) => n.view);
  const pages = views.length ? nodes.filter((n) => !n.view) : nodes;
  const nodesRef = useRef(pages);
  nodesRef.current = pages;
  const indexOf = useCallback((id: string) => nodesRef.current.findIndex((n) => n.id === id), []);

  return (
    <>
      {views.map((node) => (
        <SidebarViewItem key={node.id} node={node} indent={INDENT_BASE + depth * INDENT_STEP} />
      ))}
      {pages.map((node) => (
        <TreeItem
          key={node.id}
          node={node}
          depth={depth}
          parentType={parentType ?? (node.parentType as Container["parentType"])}
          parentId={parentType ? parentId : node.parentId}
          indexOf={indexOf}
          onRefresh={onRefresh}
          toast={toast}
        />
      ))}
    </>
  );
});

const TreeItem = memo(function TreeItem({
  node,
  depth,
  parentType,
  parentId,
  indexOf,
  onRefresh,
  toast,
}: {
  node: SidebarNode;
  depth: number;
  parentType: Container["parentType"];
  parentId: string | null;
  indexOf: (id: string) => number;
  onRefresh: () => Promise<void>;
  toast: Notify;
}) {
  const router = useRouter();
  const [open, setOpenState] = useState(false);
  const [animate, setAnimate] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const renameRequested = useRef(false);
  const startRename = () => {
    renameRequested.current = true;
    setRenaming(true);
  };
  const keepFocusForRename = (event: Event) => {
    if (renameRequested.current) event.preventDefault();
  };
  const [children, setChildren] = useState<SidebarNode[] | null>(null);
  const [loading, setLoading] = useState(false);
  // The chevron turns on the click itself; the rows open once they have arrived, in one go.
  const [opening, setOpening] = useState(false);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const { draggingId, settlingId, overId, zone, begin, end, hover, leave, drop } = useSidebarDnd();
  const active = useIsActive(node.id);
  const landing = useLanded(node.id);
  const section = useContext(SectionContext);
  const navigate = useNavigateTo();
  const prefetch = usePrefetchOnIntent(`/${node.id}`, node.kind);
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    setAnimate(true);
    setOpenState((prev) => {
      const value = typeof next === "function" ? next(prev) : next;
      rememberExpanded(node.id, value);
      return value;
    });
  };
  const isOver = overId === node.id && draggingId !== node.id;
  const expandable = node.hasChildren || !!children?.length;
  const indent = INDENT_BASE + depth * INDENT_STEP;
  const childParentType = node.kind === "database" ? "database" : "page";
  const childrenLoaded = children !== null;

  useEffect(() => {
    if (!childrenLoaded) return;
    return onPageMeta((id, patch) =>
      setChildren((prev) => (prev ? patchList(prev, id, patch) : prev)),
    );
  }, [childrenLoaded]);

  const loadChildren = async () => {
    setLoading(true);
    try {
      const kids = await apiGet<SidebarNode[]>(`/api/pages/${node.id}/children?tree=1`);
      setChildren(kids);
      return kids;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const reload = (e: Event) => {
      const detail = (e as CustomEvent<{ parentId?: string; expand?: boolean }>).detail;
      if (detail?.parentId !== node.id) return;
      apiGet<SidebarNode[]>(`/api/pages/${node.id}/children?tree=1`)
        .then((kids) => {
          setChildren(kids);
          if (detail.expand) setOpen(true);
        })
        .catch(() => {});
    };
    window.addEventListener("easel:sidebar-children", reload);
    return () => window.removeEventListener("easel:sidebar-children", reload);
  }, [node.id]);

  const restoreExpanded = useRef(node.hasChildren && expandedIds().has(node.id));
  useEffect(() => {
    if (!restoreExpanded.current) return;
    restoreExpanded.current = false;
    let cancelled = false;
    apiGet<SidebarNode[]>(`/api/pages/${node.id}/children?tree=1`)
      .then((kids) => {
        if (cancelled) return;
        setChildren(kids);
        setOpenState(true);
      })
      .catch(() => rememberExpanded(node.id, false));
    return () => {
      cancelled = true;
    };
  }, [node.id]);

  const toggle = async () => {
    if (!open && !children) {
      setOpening(true);
      try {
        await loadChildren();
      } catch {
        toast("Couldn’t load the pages inside", { tone: "error" });
        return;
      } finally {
        setOpening(false);
      }
    }
    setOpen((v) => !v);
  };

  const expand = async () => {
    if (!children) {
      try {
        await loadChildren();
      } catch {
        return;
      }
    }
    setOpen(true);
  };

  useToggleAll(section, (next) => {
    if (next) {
      if (expandable && !open && depth < EXPAND_ALL_DEPTH) void expand();
    } else if (open) setOpen(false);
  });

  // Holding a page over the middle of a closed row opens it, so it can be dropped deeper.
  const spring = useSpringOpen(
    () => void expand(),
    () => setOpen(false),
  );

  // An ancestor of the open page opens itself; the open page's row scrolls into view.
  const revealed = useRevealed(node.id);
  useEffect(() => {
    if (revealed && expandable && !open) void expand();
  }, [revealed]);
  useEffect(() => {
    if (active) rowRef.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  useEffect(() => {
    if (node.hasChildren && depth < EXPAND_ALL_DEPTH && expandingAll(section)) void expand();
  }, []);

  useEffect(() => {
    const onRefreshEvent = (event: Event) => {
      const parent = (event as CustomEvent<{ parentId?: string | null } | null>).detail?.parentId;
      if (parent !== node.id || !childrenLoaded) return;
      apiGet<SidebarNode[]>(`/api/pages/${node.id}/children?tree=1`)
        .then(setChildren)
        .catch(() => {});
    };
    const onTrashed = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string } | null>).detail?.id;
      if (id)
        setChildren((prev) =>
          prev?.some((n) => n.id === id) ? prev.filter((n) => n.id !== id) : prev,
        );
    };
    const onRemote = (event: Event) => {
      const batch = (event as CustomEvent<{ parents?: string[]; all?: boolean } | null>).detail;
      if (!childrenLoaded || !(batch?.all || batch?.parents?.includes(node.id))) return;
      apiGet<SidebarNode[]>(`/api/pages/${node.id}/children?tree=1`)
        .then(setChildren)
        .catch(() => {});
    };
    window.addEventListener("easel:sidebar-refresh", onRefreshEvent);
    window.addEventListener("easel:sidebar-remote", onRemote);
    window.addEventListener("easel:page-trashed", onTrashed);
    return () => {
      window.removeEventListener("easel:sidebar-remote", onRemote);
      window.removeEventListener("easel:sidebar-refresh", onRefreshEvent);
      window.removeEventListener("easel:page-trashed", onTrashed);
    };
  }, [node.id, childrenLoaded]);

  const addChild = async (kind: "page" | "database") => {
    const body = { parentType: childParentType, parentId: node.id };
    const made = kind === "page" ? announceNewPage() : null;
    try {
      const created =
        kind === "page"
          ? await apiPost<{ id: string }>("/api/pages", body)
          : await apiPost<{ databaseId: string }>("/api/databases", {
              ...body,
              title: "Untitled",
              layout: "table",
            });
      const id = "id" in created ? created.id : created.databaseId;
      setChildren((prev) => [
        ...(prev ?? []),
        {
          id,
          title: kind === "page" ? "" : "Untitled",
          icon: null,
          kind,
          hasChildren: false,
          parentId: node.id,
          parentType: childParentType,
          sortIndex: Number.MAX_SAFE_INTEGER,
        },
      ]);
      setOpen(true);
      made?.(id);
      announceNavigation({
        id,
        title: kind === "database" ? "Untitled" : "",
        icon: null,
        kind,
        cover: null,
        fresh: true,
      });
      router.push(`/${id}`);
      if (kind === "database" && childParentType === "page")
        offerDatabaseTemplates(toast, id, { parentType: "page", parentId: node.id });
      await loadChildren();
      await onRefresh();
    } catch (e) {
      made?.(null);
      toast((e as Error).message || `Could not create the ${kind}`, { tone: "error" });
    }
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    spring.cancel();
    if (!draggingId || draggingId === node.id) return end();
    const inside = zone === "inside";
    const target: MoveTarget = inside
      ? { parentType: childParentType, parentId: node.id, index: 0 }
      : { parentType, parentId, index: indexOf(node.id) + (zone === "after" ? 1 : 0) };
    if (inside) {
      setOpen(true);
      if (!children) setLoading(true);
    }
    const moved = await drop(target);
    if (!inside) return;
    if (!moved) {
      setLoading(false);
      return;
    }
    try {
      await loadChildren();
    } catch {
      toast("Couldn’t refresh the pages inside", { tone: "error" });
    }
  };

  const pageRef = {
    id: node.id,
    title: node.title,
    icon: node.icon,
    kind: node.kind,
    parentId: node.parentId,
  };
  const menu = (variant: "context" | "dropdown") => (
    <PageMenuBody
      page={pageRef}
      variant={variant}
      open={false}
      onRename={startRename}
      // The "+" only makes a page, so both menus carry every other kind of thing to add inside.
      inside={{
        page: () => void addChild("page"),
        database: () => void addChild("database"),
        base:
          node.kind === "database"
            ? undefined
            : () => requestBase({ parentType: "page", parentId: node.id }),
        template:
          node.kind === "database"
            ? undefined
            : () => openTemplates({ parentType: "page", parentId: node.id }),
      }}
    />
  );

  const pageIcon = <PageIcon icon={node.icon} size={15} kind={node.kind} />;

  return (
    // A page made a moment ago (its optimistic row, sorted last until the server answers)
    // fades into the tree rather than popping in.
    <div
      ref={spring.wrapperRef}
      className={node.sortIndex === Number.MAX_SAFE_INTEGER ? "easel-sidebar-new" : undefined}
    >
      <Popover open={renaming} onOpenChange={setRenaming}>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <PopoverAnchor asChild>
              <div
                ref={rowRef}
                draggable
                onDragStart={(e) => {
                  if ((e.target as HTMLElement).closest?.("[data-no-drag]")) {
                    e.preventDefault();
                    return;
                  }
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", node.id);
                  begin(node.id);
                }}
                onDragEnd={end}
                onDragOver={(e) => {
                  if (!draggingId || draggingId === node.id || !rowRef.current) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const zoneHere = zoneFromEvent(e, rowRef.current, true);
                  hover(node.id, zoneHere);
                  spring.arm(zoneHere === "inside" && expandable && !open);
                }}
                onDragLeave={(e) => {
                  leave(node.id);
                  if (leftElement(e, rowRef.current)) spring.cancel();
                }}
                onDrop={onDrop}
                data-active={active || undefined}
                data-landed={landing ?? undefined}
                className={cn(
                  "group cursor-pointer select-none pr-1",
                  rowClass,
                  active
                    ? "bg-[var(--sidebar-active)] text-[var(--text-primary)]"
                    : "hover:bg-[var(--sidebar-hover)] data-[state=open]:bg-[var(--sidebar-hover)]",
                  (draggingId === node.id || settlingId === node.id) && "opacity-40",
                  insideClass(isOver, zone),
                )}
                style={{ paddingLeft: indent }}
              >
                <DropIndicator active={isOver} zone={zone} indent={indent} />
                {expandable ? (
                  <button
                    type="button"
                    data-no-drag
                    draggable={false}
                    className="group/toggle easel-hover flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)]"
                    onClick={(e) => {
                      e.preventDefault();
                      void toggle();
                    }}
                    aria-expanded={open}
                    aria-label={`${open ? "Collapse" : "Expand"} ${pageTitleText(node.title, node.firstLine)}`}
                  >
                    <span className="flex items-center justify-center group-hover:hidden group-focus-visible/toggle:hidden">
                      {pageIcon}
                    </span>
                    <span className="hidden items-center justify-center group-hover:flex group-focus-visible/toggle:flex">
                      <span className="easel-chevron flex" data-open={open || opening}>
                        <ChevronRight size={14} />
                      </span>
                    </span>
                  </button>
                ) : (
                  <span
                    aria-hidden
                    className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-tertiary)]"
                  >
                    {pageIcon}
                  </span>
                )}
                <Link
                  href={`/${node.id}`}
                  draggable={false}
                  prefetch={false}
                  {...prefetch}
                  onClick={(e) => navigate(e, node)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "ml-1.5 flex min-w-0 flex-1 items-center rounded-[4px] py-1 focus-visible:outline-offset-[-2px]",
                    active
                      ? "font-medium text-[var(--text-primary)]"
                      : "text-[var(--sidebar-text)]",
                  )}
                >
                  <PageTitle
                    title={node.title}
                    firstLine={node.firstLine}
                    className="truncate text-[14px]"
                  />
                </Link>
                <Menu>
                  <MenuTrigger asChild>
                    <button
                      type="button"
                      data-no-drag
                      draggable={false}
                      className={addButtonClass}
                      aria-label={`${pageTitleText(node.title, node.firstLine)} options`}
                    >
                      <MoreHorizontal size={14} />
                    </button>
                  </MenuTrigger>
                  <MenuContent onCloseAutoFocus={keepFocusForRename}>
                    {menu("dropdown")}
                  </MenuContent>
                </Menu>
                <AddMenu
                  label={`Add a page inside ${pageTitleText(node.title, node.firstLine)}`}
                  onCreatePage={() => void addChild("page")}
                  onCreateDatabase={() => void addChild("database")}
                  onCreateBase={
                    node.kind === "database"
                      ? undefined
                      : () => requestBase({ parentType: "page", parentId: node.id })
                  }
                  onCreateFromTemplate={
                    node.kind === "database"
                      ? undefined
                      : () => openTemplates({ parentType: "page", parentId: node.id })
                  }
                  className={addButtonClass}
                >
                  <Plus size={14} />
                </AddMenu>
              </div>
            </PopoverAnchor>
          </ContextMenuTrigger>
          <ContextMenuContent onCloseAutoFocus={keepFocusForRename}>
            {menu("context")}
          </ContextMenuContent>
        </ContextMenu>
        {renaming ? (
          <RenamePopover
            node={node}
            onDone={() => {
              renameRequested.current = false;
              setRenaming(false);
            }}
            toast={toast}
          />
        ) : null}
      </Popover>

      <div className={collapseClass(open, animate)} inert={!open}>
        <div className="overflow-hidden">
          {loading ? (
            <EmptyChildren indent={indent + INDENT_STEP} label="Loading…" loading />
          ) : children?.length ? (
            <div
              className="easel-sidebar-children mt-px flex flex-col gap-px"
              style={guideStyle(indent)}
            >
              <TreeList
                nodes={children}
                depth={depth + 1}
                parentType={childParentType}
                parentId={node.id}
                onRefresh={onRefresh}
                toast={toast}
              />
            </div>
          ) : (
            <EmptyChildren indent={indent + INDENT_STEP} />
          )}
        </div>
      </div>
    </div>
  );
});

function RenamePopover({
  node,
  onDone,
  toast,
}: {
  node: SidebarNode;
  onDone: () => void;
  toast: Notify;
}) {
  const [value, setValue] = useState(node.title === "Untitled" ? "" : node.title);
  const done = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const commit = async () => {
    if (done.current) return;
    done.current = true;
    onDone();
    const title = value.trim();
    if (title === node.title || (!title && node.title === "Untitled")) return;
    window.dispatchEvent(new CustomEvent("easel:page-meta", { detail: { id: node.id, title } }));
    try {
      await apiPatch(`/api/pages/${node.id}`, { title });
    } catch (e) {
      window.dispatchEvent(
        new CustomEvent("easel:page-meta", { detail: { id: node.id, title: node.title } }),
      );
      // A locked page says so ("Unlock it to make changes"); anything else stays generic.
      const message = (e as Error).message ?? "";
      toast(/locked/i.test(message) ? message : "Couldn’t rename the page", { tone: "error" });
    }
  };

  return (
    <PopoverContent
      side="bottom"
      align="start"
      sideOffset={2}
      className="flex w-[min(320px,calc(100vw-24px))] items-center gap-1.5 p-1"
      onOpenAutoFocus={(e) => e.preventDefault()}
      onCloseAutoFocus={(e) => e.preventDefault()}
      onEscapeKeyDown={() => {
        done.current = true;
      }}
      onFocusOutside={(e) => e.preventDefault()}
      onPointerDownOutside={() => void commit()}
    >
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] shadow-[inset_0_0_0_1px_var(--border-strong)]">
        <PageIcon icon={node.icon} size={16} kind={node.kind} />
      </span>
      <input
        ref={inputRef}
        data-bare
        value={value}
        placeholder="Untitled"
        aria-label="Page name"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void commit();
          }
        }}
        className="h-7 min-w-0 flex-1 rounded-[6px] bg-[var(--bg-input)] px-2 text-[14px] text-[var(--text-primary)] shadow-[inset_0_0_0_1px_var(--border-strong)] outline-none placeholder:text-[var(--text-quaternary)] focus:shadow-[var(--shadow-focus)]"
      />
    </PopoverContent>
  );
}
