"use client";

import { roomLabel } from "@/lib/chat/format";
import type { ChatCategory, ChatRoomSummary } from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import type { MenuInput } from "@/lib/menu-entries";
import {
  type CustomSection,
  type PlacedEntry,
  type SidebarItemId,
  type SidebarPrefs,
  placeEntry,
  placedSection,
} from "@/lib/sidebar-prefs";
import type { SidebarTeamspace } from "@/server/db/queries/sidebar";
import { CountPill, RoomIcon } from "@/ui/chat/bits";
import { chatPush, isChatPath } from "@/ui/chat/chat-router";
import { openChatDialog } from "@/ui/chat/dialog-host";
import { prefetchMessages } from "@/ui/chat/message-cache";
import { groupByCategory, sortRooms, useOptionalChat } from "@/ui/chat/store";
import {
  Bell,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Hash,
  Layers,
  Link2,
  LogOut,
  MessageSquareText,
  Pencil,
  Plus,
  Search,
  Settings2,
  Star,
  Tag,
  Trash2,
  X,
} from "@/ui/icons";
import { PageIcon, type PageIconValue } from "@/ui/page-icon";
import { StatusLine } from "@/ui/profile/bits";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  type ReactNode,
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "../button";
import { useConfirm } from "../confirm";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "../dialog";
import { Input } from "../inputs";
import { EntriesContextMenu } from "../menu-entries";
import { useToast } from "../toast";
import { Tooltip } from "../tooltip";
import { useLinkActions } from "./page-actions";
import { addButtonClass, navRowClass, useDisclosure } from "./sidebar-bits";
import { updateSidebarPrefs } from "./sidebar-prefs";
import { TeamspaceTile } from "./teamspace-tile";

/**
 * Easel Chat in the sidebar: the rows for channels and conversations, channel categories, and
 * the person's own arrangement of them. Any conversation can be put in any section (a custom
 * one, a teamspace, Favourites), Slack style, and comes out of Channels or Direct messages when
 * it is. If the section it was put in isn't in the layout on screen, it shows in its usual
 * place instead, so nothing disappears by switching layouts.
 */

// ---------------------------------------------------------------------------------------------
// Where every room goes

type Placement = {
  /** Rooms put in a section that this layout shows, by section key, in the person's order. */
  placed: Map<string, ChatRoomSummary[]>;
  channels: ChatRoomSummary[];
  conversations: ChatRoomSummary[];
};

type ChatSidebar = Placement & {
  prefs: SidebarPrefs;
  teamspaces: SidebarTeamspace[];
  /** Sections a room can be put in, for "Move to". */
  targets: {
    key: string;
    label: string;
    icon: ReactNode;
    group: "mine" | "built-in" | "teamspace";
  }[];
};

const Ctx = createContext<ChatSidebar | null>(null);

/** Shown in the sidebar: joined channels, and conversations that aren't closed (or have news). */
const listed = (r: ChatRoomSummary) =>
  r.kind === "channel" ? r.joined && !r.hidden : !r.hidden || r.unread > 0;

/** Where every room goes in the layout on screen; the sidebar hands it to `ChatSidebarProvider`. */
export function useChatSidebarValue({
  prefs,
  items,
  teamspaces,
}: {
  prefs: SidebarPrefs;
  /** The items the layout on screen shows. */
  items: SidebarItemId[];
  teamspaces: SidebarTeamspace[];
}): ChatSidebar {
  const chat = useOptionalChat();
  const rooms = chat?.enabled ? chat.rooms : null;
  const value = useMemo<ChatSidebar>(() => {
    const shown = new Set<string>(items);
    const hiddenTs = new Set(prefs.hiddenTeamspaces);
    const rendered = (key: string) => {
      if (shown.has(key)) return true;
      if (!key.startsWith("teamspace:")) return false;
      const id = key.slice(10);
      return shown.has("teamspaces") && !hiddenTs.has(id) && teamspaces.some((t) => t.id === id);
    };
    const placed = new Map<string, ChatRoomSummary[]>();
    const channels: ChatRoomSummary[] = [];
    const conversations: ChatRoomSummary[] = [];
    const byId = new Map((rooms ?? []).filter(listed).map((r) => [r.id, r]));
    // In the person's order: walk their lists, then everything left goes to its usual place.
    for (const [key, entries] of Object.entries(prefs.placements)) {
      if (!rendered(key)) continue;
      for (const entry of entries) {
        const room = entry.startsWith("chat:") ? byId.get(entry.slice(5)) : undefined;
        if (!room) continue;
        byId.delete(room.id);
        const list = placed.get(key) ?? [];
        list.push(room);
        placed.set(key, list);
      }
    }
    for (const room of byId.values())
      (room.kind === "channel" ? channels : conversations).push(room);
    const targets: ChatSidebar["targets"] = [
      ...prefs.customSections.map((s) => ({
        key: `section:${s.id}`,
        label: s.name,
        icon: <Layers size={15} />,
        group: "mine" as const,
      })),
      { key: "favorites", label: "Favourites", icon: <Star size={15} />, group: "built-in" },
      { key: "channels", label: "Channels", icon: <Hash size={15} />, group: "built-in" },
      {
        key: "direct-messages",
        label: "Direct messages",
        icon: <MessageSquareText size={15} />,
        group: "built-in",
      },
      ...teamspaces.map((t) => ({
        key: `teamspace:${t.id}`,
        label: t.name,
        icon: <TeamspaceTile name={t.name} icon={t.icon} color={t.color} size={16} />,
        group: "teamspace" as const,
      })),
    ];
    return {
      placed,
      channels: sortRooms(channels),
      conversations: sortRooms(conversations),
      prefs,
      teamspaces,
      targets,
    };
  }, [rooms, prefs, items, teamspaces]);
  return value;
}

export function ChatSidebarProvider({
  value,
  children,
}: {
  value: ChatSidebar;
  children: ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const useChatSidebar = () => useContext(Ctx);

const NO_CATEGORY = "none";

const usualSection = (room: ChatRoomSummary) =>
  room.kind === "channel" ? "channels" : "direct-messages";

function place(entry: PlacedEntry, to: string | null, before?: PlacedEntry | null) {
  updateSidebarPrefs((prev) => ({
    placements: placeEntry(prev.placements, entry, to, { before }),
  }));
}

/** Puts a room in a section; its usual section means "back where it belongs". */
function moveRoom(room: ChatRoomSummary, to: string, before?: PlacedEntry | null) {
  place(`chat:${room.id}`, to === usualSection(room) ? null : to, before);
}

// ---------------------------------------------------------------------------------------------
// Dragging conversations between sections

const DRAG_TYPE = "application/x-easel-chat";
let dragging: { room: ChatRoomSummary } | null = null;
const dragListeners = new Set<() => void>();
const setDragging = (next: typeof dragging) => {
  dragging = next;
  for (const l of dragListeners) l();
};
const subscribeDrag = (l: () => void) => {
  dragListeners.add(l);
  return () => {
    dragListeners.delete(l);
  };
};

/** True while a conversation is being dragged in the sidebar. */
export function useChatDragging(): boolean {
  return useSyncExternalStore(
    subscribeDrag,
    () => !!dragging,
    () => false,
  );
}

const carriesChat = (e: React.DragEvent) => !!dragging && e.dataTransfer.types.includes(DRAG_TYPE);

/**
 * A section header (or a teamspace row) that takes a dropped conversation. Spread `handlers`
 * on the element and use `over` to light it up.
 */
export function useChatDrop(key: string, onDropped?: () => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    handlers: {
      onDragOver: (e: React.DragEvent) => {
        if (!carriesChat(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        if (!over) setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: React.DragEvent) => {
        if (!carriesChat(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const room = dragging?.room;
        setDragging(null);
        if (room) {
          moveRoom(room, key);
          onDropped?.();
        }
      },
    },
  };
}

// ---------------------------------------------------------------------------------------------
// One room

function useRoomMenu(room: ChatRoomSummary, section: string): MenuInput[] {
  const chat = useOptionalChat();
  const sidebar = useChatSidebar();
  const links = useLinkActions();
  const confirm = useConfirm();
  const { toast } = useToast();
  const router = useRouter();
  const pathname = usePathname();
  if (!chat || !sidebar) return [];
  const href = chat.href(room.id);
  const entry: PlacedEntry = `chat:${room.id}`;
  const at = placedSection(sidebar.prefs, entry) ?? usualSection(room);
  const channel = room.kind === "channel";

  const markRead = () => {
    chat.patchRoom(room.id, { unread: 0, mentions: 0, lastReadSeq: room.lastSeq });
    void apiPost(`/api/chat/rooms/${room.id}/read`, { seq: room.lastSeq }).catch(() => {});
  };
  const setNotify = (notify: ChatRoomSummary["notify"]) => {
    chat.patchRoom(room.id, { notify });
    void apiPatch(`/api/chat/rooms/${room.id}/prefs`, { notify }).catch(() =>
      toast("Couldn’t change notifications", { tone: "error" }),
    );
  };
  const setCategory = (categoryId: string | null) => {
    chat.patchRoom(room.id, { categoryId });
    apiPatch<{ room: ChatRoomSummary }>(`/api/chat/rooms/${room.id}`, { categoryId })
      .then((res) => chat.upsertRoom(res.room))
      .catch((e) => {
        chat.patchRoom(room.id, { categoryId: room.categoryId });
        toast(e instanceof ApiError ? e.message : "Couldn’t move the channel", { tone: "error" });
      });
  };
  const leave = async () => {
    if (room.kind === "dm") {
      chat.patchRoom(room.id, { hidden: true });
      void apiPatch(`/api/chat/rooms/${room.id}/prefs`, { hidden: true }).catch(() => {});
    } else {
      const ok = await confirm({
        title: channel ? `Leave #${room.name}?` : "Leave this group?",
        description:
          channel && room.visibility === "public"
            ? "You can join again from Browse channels."
            : "You’ll need someone in it to add you back.",
        confirmLabel: "Leave",
      });
      if (!ok) return;
      try {
        await apiPost(`/api/chat/rooms/${room.id}/leave`);
        chat.dropRoom(room.id);
        place(entry, null);
      } catch (e) {
        toast(e instanceof ApiError ? e.message : "Couldn’t leave", { tone: "error" });
        return;
      }
    }
    if (pathname === href || pathname.startsWith(`${href}/`)) chatPush(router, chat.href());
  };

  const target = (t: ChatSidebar["targets"][number]): MenuInput => ({
    type: "check",
    label: t.label,
    icon: t.icon,
    checked: at === t.key,
    onChange: () => moveRoom(room, t.key),
  });
  const mine = sidebar.targets.filter((t) => t.group === "mine");
  const builtIn = sidebar.targets.filter((t) => t.group === "built-in");
  const teamspaces = sidebar.targets.filter((t) => t.group === "teamspace");

  return [
    room.unread > 0 && {
      type: "item",
      label: "Mark as read",
      icon: <CheckCheck size={15} />,
      onSelect: markRead,
    },
    {
      type: "sub",
      label: "Move to",
      icon: <Layers size={15} />,
      entries: [
        mine.length > 0 && { type: "label", label: "Your sections" },
        ...mine.map(target),
        {
          type: "item",
          label: "New section…",
          icon: <Plus size={15} />,
          onSelect: () => openNewSection(entry),
        },
        { type: "separator" },
        ...builtIn.map(target),
        teamspaces.length > 0 && { type: "separator" },
        teamspaces.length > 0 && { type: "label", label: "Teamspaces" },
        ...teamspaces.map(target),
      ],
    },
    channel &&
      room.canManage &&
      chat.categories.length > 0 && {
        type: "sub",
        label: "Category",
        icon: <Tag size={15} />,
        entries: [
          { type: "label", label: "For everyone in the workspace" },
          {
            type: "radios",
            value: room.categoryId ?? NO_CATEGORY,
            onChange: (v) => setCategory(v === NO_CATEGORY ? null : v),
            options: [
              { value: NO_CATEGORY, label: "No category" },
              ...chat.categories.map((c) => ({ value: c.id, label: c.name })),
            ],
          },
        ],
      },
    {
      type: "sub",
      label: "Notifications",
      icon: <Bell size={15} />,
      entries: [
        {
          type: "radios",
          value: room.notify,
          onChange: (v) => setNotify(v as ChatRoomSummary["notify"]),
          options: [
            { value: "all", label: "All messages" },
            { value: "mentions", label: "Mentions only" },
            { value: "none", label: "Nothing (mute)" },
          ],
        },
      ],
    },
    { type: "separator" },
    {
      type: "item",
      label: "Copy link",
      icon: <Link2 size={15} />,
      onSelect: () => void links.copyLink(href),
    },
    at !== usualSection(room) &&
      section !== usualSection(room) && {
        type: "item",
        label: `Back to ${channel ? "Channels" : "Direct messages"}`,
        icon: <X size={15} />,
        onSelect: () => place(entry, null),
      },
    { type: "separator" },
    {
      type: "item",
      label: room.kind === "dm" ? "Close conversation" : channel ? "Leave channel" : "Leave group",
      icon: room.kind === "dm" ? <X size={15} /> : <LogOut size={15} />,
      danger: room.kind !== "dm",
      onSelect: () => void leave(),
    },
  ];
}

/**
 * A room's row: bold when unread, a mention count, muted when muted. Dragged, it can go into
 * another section; dropped on a row in a section of the person's own, it goes before that row.
 */
export function ChatRoomRow({
  room,
  section,
  reorderable,
  indent,
}: {
  room: ChatRoomSummary;
  /** Left padding, for rows nested under a teamspace. */
  indent?: number;
  /** The section it is drawn in. */
  section: string;
  /** Drops on this row put the dragged room before it (sections the person orders). */
  reorderable?: boolean;
}) {
  const chat = useOptionalChat();
  const pathname = usePathname();
  const router = useRouter();
  const menu = useRoomMenu(room, section);
  const [over, setOver] = useState(false);
  const [dragged, setDragged] = useState(false);
  if (!chat) return null;
  const href = chat.href(room.id);
  const active = pathname === href || pathname.startsWith(`${href}/`);
  const unread = room.unread > 0 && room.notify !== "none";
  const channel = room.kind === "channel";
  return (
    <EntriesContextMenu entries={menu}>
      <Link
        href={href}
        prefetch={false}
        // The pointer (or a finger) reaching the row starts loading the room's messages, so the
        // click finds them ready.
        onPointerEnter={() => void prefetchMessages(room.id)}
        onTouchStart={() => void prefetchMessages(room.id)}
        onFocus={() => void prefetchMessages(room.id)}
        onClick={(e) => {
          // Room to room is only the address changing (chat-router.ts): no server round trip.
          if (
            e.defaultPrevented ||
            e.button !== 0 ||
            e.metaKey ||
            e.ctrlKey ||
            e.shiftKey ||
            e.altKey
          )
            return;
          if (!isChatPath(window.location.pathname)) return;
          e.preventDefault();
          chatPush(router, href);
        }}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData(DRAG_TYPE, room.id);
          setDragging({ room });
          setDragged(true);
        }}
        onDragEnd={() => {
          setDragging(null);
          setDragged(false);
        }}
        onDragOver={
          reorderable
            ? (e) => {
                if (!carriesChat(e) || dragging?.room.id === room.id) return;
                e.preventDefault();
                e.stopPropagation();
                if (!over) setOver(true);
              }
            : undefined
        }
        onDragLeave={reorderable ? () => setOver(false) : undefined}
        onDrop={
          reorderable
            ? (e) => {
                if (!carriesChat(e)) return;
                e.preventDefault();
                e.stopPropagation();
                setOver(false);
                const moving = dragging?.room;
                setDragging(null);
                if (moving && moving.id !== room.id)
                  place(`chat:${moving.id}`, section, `chat:${room.id}`);
              }
            : undefined
        }
        aria-current={active ? "page" : undefined}
        style={indent ? { paddingLeft: indent } : undefined}
        className={cn(
          "group easel-sidebar-chat-row",
          navRowClass(active),
          unread && !active && "is-unread",
          room.notify === "none" && !unread && "is-muted",
          dragged && "opacity-40",
          over && "is-drop-before",
        )}
      >
        <span className="flex h-5 w-5 shrink-0 items-center justify-center">
          <RoomIcon room={room} size={channel ? 15 : 14} />
        </span>
        <span className="min-w-0 flex-1 truncate">{roomLabel(room)}</span>
        {room.kind === "dm" && room.members[0] ? (
          <StatusLine
            status={(chat.people[room.members[0].id] ?? room.members[0]).status}
            emojiOnly
            className="shrink-0 text-[13px]"
          />
        ) : null}
        <CountPill count={room.mentions} className="mr-1" />
      </Link>
    </EntriesContextMenu>
  );
}

/** The rooms put in a section, in the person's order (above that section's own rows). */
export function PlacedChatRows({ section, indent }: { section: string; indent?: number }) {
  const sidebar = useChatSidebar();
  const rooms = sidebar?.placed.get(section);
  if (!rooms?.length) return null;
  return (
    <>
      {rooms.map((room) => (
        <ChatRoomRow key={room.id} room={room} section={section} reorderable indent={indent} />
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Channels and Direct messages

/** Direct messages and groups that stayed in their usual section. */
export function ConversationRows() {
  const sidebar = useChatSidebar();
  return (
    <>
      <PlacedChatRows section="direct-messages" />
      {sidebar?.conversations.map((room) => (
        <ChatRoomRow key={room.id} room={room} section="direct-messages" />
      ))}
    </>
  );
}

export function useConversationCount(): number {
  const sidebar = useChatSidebar();
  return (
    (sidebar?.conversations.length ?? 0) + (sidebar?.placed.get("direct-messages")?.length ?? 0)
  );
}

export function useChannelCount(): number {
  const sidebar = useChatSidebar();
  return (sidebar?.channels.length ?? 0) + (sidebar?.placed.get("channels")?.length ?? 0);
}

/**
 * Channels that stayed in Channels, under the workspace's categories: uncategorised first,
 * then each category with a heading that folds. A folded category still shows the channels
 * with something new in them and the one you're in, as on Discord.
 */
export function ChannelRows() {
  const chat = useOptionalChat();
  const sidebar = useChatSidebar();
  const groups = useMemo(
    () => groupByCategory(sidebar?.channels ?? [], chat?.categories ?? []),
    [sidebar?.channels, chat?.categories],
  );
  if (!chat || !sidebar) return null;
  return (
    <>
      <PlacedChatRows section="channels" />
      {groups.map(({ category, rooms }) =>
        category ? (
          rooms.length || chat.canManageCategories ? (
            <CategoryGroup key={category.id} category={category} rooms={rooms} />
          ) : null
        ) : (
          rooms.map((room) => <ChatRoomRow key={room.id} room={room} section="channels" />)
        ),
      )}
    </>
  );
}

function CategoryGroup({ category, rooms }: { category: ChatCategory; rooms: ChatRoomSummary[] }) {
  const chat = useOptionalChat();
  const pathname = usePathname();
  const confirm = useConfirm();
  const { toast } = useToast();
  const [open, setOpen] = useDisclosure(`chat-category:${category.id}`);
  if (!chat) return null;
  const unread = rooms.filter((r) => r.unread > 0 && r.notify !== "none");
  const shown = open
    ? rooms
    : rooms.filter((r) => {
        const href = chat.href(r.id);
        return (
          (r.unread > 0 && r.notify !== "none") ||
          pathname === href ||
          pathname.startsWith(`${href}/`)
        );
      });
  const markAllRead = () => {
    for (const r of unread) {
      chat.patchRoom(r.id, { unread: 0, mentions: 0, lastReadSeq: r.lastSeq });
      void apiPost(`/api/chat/rooms/${r.id}/read`, { seq: r.lastSeq }).catch(() => {});
    }
  };
  const remove = async () => {
    const ok = await confirm({
      title: `Delete the ${category.name} category?`,
      description: "Its channels stay, without a category. This changes it for everyone.",
      confirmLabel: "Delete category",
    });
    if (!ok) return;
    try {
      await apiDelete(`/api/chat/categories/${category.id}`);
      chat.setCategories(chat.categories.filter((c) => c.id !== category.id));
      void chat.refresh();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t delete the category", { tone: "error" });
    }
  };
  const manage = chat.canManageCategories;
  const entries: MenuInput[] = [
    unread.length > 0 && {
      type: "item",
      label: "Mark all as read",
      icon: <CheckCheck size={15} />,
      onSelect: markAllRead,
    },
    {
      type: "item",
      label: open ? "Collapse category" : "Expand category",
      icon: open ? <ChevronDown size={15} /> : <ChevronRight size={15} />,
      onSelect: () => setOpen((v) => !v),
    },
    { type: "separator" },
    {
      type: "item",
      label: "New channel here",
      icon: <Plus size={15} />,
      onSelect: () => openChatDialog({ kind: "channel", categoryId: category.id }),
    },
    manage && {
      type: "item",
      label: "Rename category",
      icon: <Pencil size={15} />,
      onSelect: () =>
        openNameDialog({
          title: "Rename category",
          label: "Name",
          initial: category.name,
          submit: "Rename",
          onSubmit: async (name) => {
            const res = await apiPatch<{ category: ChatCategory }>(
              `/api/chat/categories/${category.id}`,
              { name },
            );
            chat.setCategories(
              chat.categories.map((c) => (c.id === category.id ? res.category : c)),
            );
          },
        }),
    },
    manage && {
      type: "item",
      label: "Manage categories",
      icon: <Settings2 size={15} />,
      onSelect: () => openChatDialog("categories"),
    },
    manage && { type: "separator" },
    manage && {
      type: "item",
      label: "Delete category",
      icon: <Trash2 size={15} />,
      danger: true,
      onSelect: () => void remove(),
    },
  ];
  return (
    <div className="easel-sidebar-chat-category">
      <EntriesContextMenu entries={entries}>
        <div className="group easel-sidebar-chat-category-head">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="flex min-w-0 flex-1 items-center gap-1 text-left focus-visible:outline-offset-[-2px]"
          >
            <ChevronDown
              size={11}
              aria-hidden
              className={cn(
                "shrink-0 transition-transform duration-(--dur-collapse) ease-(--ease-out)",
                !open && "-rotate-90",
              )}
            />
            <span className="truncate">{category.name}</span>
            {!open && unread.length ? (
              <span className="easel-sidebar-chat-dot" aria-hidden />
            ) : null}
          </button>
          <Tooltip label="New channel here">
            <button
              type="button"
              className={addButtonClass}
              aria-label={`New channel in ${category.name}`}
              onClick={() => openChatDialog({ kind: "channel", categoryId: category.id })}
            >
              <Plus size={13} />
            </button>
          </Tooltip>
        </div>
      </EntriesContextMenu>
      {shown.map((room) => (
        <ChatRoomRow key={room.id} room={room} section="channels" />
      ))}
      {open && !rooms.length ? (
        <div className="easel-sidebar-chat-empty">No channels yet</div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Sections of the person's own

/** The rows of a custom section: its conversations and pages, in the person's order. */
export function CustomSectionRows({
  section,
  renderPage,
}: {
  section: CustomSection;
  renderPage: (pageId: string) => ReactNode;
}) {
  const sidebar = useChatSidebar();
  const key = `section:${section.id}`;
  const entries = sidebar?.prefs.placements[key] ?? [];
  const rooms = new Map((sidebar?.placed.get(key) ?? []).map((r) => [r.id, r]));
  const rows = entries
    .map((entry) => {
      if (entry.startsWith("page:")) return <span key={entry}>{renderPage(entry.slice(5))}</span>;
      const room = rooms.get(entry.slice(5));
      return room ? <ChatRoomRow key={entry} room={room} section={key} reorderable /> : null;
    })
    .filter(Boolean);
  if (rows.length) return <>{rows}</>;
  return (
    <button
      type="button"
      className="easel-sidebar-chat-empty is-action"
      onClick={() => openAddToSection(section)}
    >
      Drag conversations here, or add some
    </button>
  );
}

export function customSectionEntries(section: CustomSection): MenuInput[] {
  return [
    {
      type: "item",
      label: "Add conversations and pages…",
      icon: <Plus size={15} />,
      onSelect: () => openAddToSection(section),
    },
    {
      type: "item",
      label: "Rename section",
      icon: <Pencil size={15} />,
      onSelect: () =>
        openNameDialog({
          title: "Rename section",
          label: "Name",
          initial: section.name,
          submit: "Rename",
          onSubmit: (name) =>
            updateSidebarPrefs((prev) => ({
              customSections: prev.customSections.map((s) =>
                s.id === section.id ? { ...s, name } : s,
              ),
            })),
        }),
    },
    {
      type: "item",
      label: "Delete section",
      icon: <Trash2 size={15} />,
      danger: true,
      onSelect: () => window.dispatchEvent(new CustomEvent(DELETE_SECTION, { detail: section })),
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Dialogs: naming things, adding to a section, deleting a section. Opened by events so any
// menu can ask without owning the dialog.

type NameRequest = {
  title: string;
  label: string;
  description?: string;
  initial?: string;
  submit: string;
  onSubmit: (name: string) => unknown | Promise<unknown>;
};
const NAME_DIALOG = "easel:sidebar-name-dialog";
const ADD_TO_SECTION = "easel:sidebar-add-to-section";
const DELETE_SECTION = "easel:sidebar-delete-section";
const NEW_SECTION = "easel:sidebar-new-section";

export function openNameDialog(request: NameRequest) {
  window.dispatchEvent(new CustomEvent(NAME_DIALOG, { detail: request }));
}
export function openAddToSection(section: CustomSection) {
  window.dispatchEvent(new CustomEvent(ADD_TO_SECTION, { detail: section }));
}
/** Asks for a name, makes the section in the layout on screen, and puts `entry` in it. */
export function openNewSection(entry?: PlacedEntry) {
  window.dispatchEvent(new CustomEvent(NEW_SECTION, { detail: entry ?? null }));
}

/** Mounted once by the sidebar. */
export function SidebarSectionDialogs({
  onCreateSection,
  onDeleteSection,
}: {
  /** Makes a custom section in the layout on screen and returns its id. */
  onCreateSection: (name: string) => string;
  onDeleteSection: (id: string) => void;
}) {
  const [naming, setNaming] = useState<NameRequest | null>(null);
  const [adding, setAdding] = useState<CustomSection | null>(null);
  const confirm = useConfirm();
  const latest = useRef({ onCreateSection, onDeleteSection });
  latest.current = { onCreateSection, onDeleteSection };
  useEffect(() => {
    const onName = (e: Event) => setNaming((e as CustomEvent<NameRequest>).detail);
    const onAdd = (e: Event) => setAdding((e as CustomEvent<CustomSection>).detail);
    const onNew = (e: Event) => {
      const entry = (e as CustomEvent<PlacedEntry | null>).detail;
      setNaming({
        title: "New section",
        label: "Name",
        description: "A section of your own in the sidebar, for conversations and pages.",
        submit: "Create section",
        onSubmit: (name) => {
          const id = latest.current.onCreateSection(name);
          if (entry) place(entry, `section:${id}`);
        },
      });
    };
    const onDelete = async (e: Event) => {
      const section = (e as CustomEvent<CustomSection>).detail;
      const ok = await confirm({
        title: `Delete ${section.name}?`,
        description:
          "Its conversations go back to Channels and Direct messages, and its page shortcuts are removed. The pages themselves stay.",
        confirmLabel: "Delete section",
      });
      if (ok) latest.current.onDeleteSection(section.id);
    };
    window.addEventListener(NAME_DIALOG, onName);
    window.addEventListener(ADD_TO_SECTION, onAdd);
    window.addEventListener(NEW_SECTION, onNew);
    window.addEventListener(DELETE_SECTION, onDelete);
    return () => {
      window.removeEventListener(NAME_DIALOG, onName);
      window.removeEventListener(ADD_TO_SECTION, onAdd);
      window.removeEventListener(NEW_SECTION, onNew);
      window.removeEventListener(DELETE_SECTION, onDelete);
    };
  }, [confirm]);
  return (
    <>
      <NameDialog request={naming} onClose={() => setNaming(null)} />
      <AddToSectionDialog section={adding} onClose={() => setAdding(null)} />
    </>
  );
}

function NameDialog({ request, onClose }: { request: NameRequest | null; onClose: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  useEffect(() => {
    if (request) setName(request.initial ?? "");
  }, [request]);
  const submit = async () => {
    const value = name.replace(/\s+/g, " ").trim();
    if (!value || !request) return;
    setBusy(true);
    try {
      await request.onSubmit(value);
      onClose();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t save that", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!request} onOpenChange={(o) => !o && onClose()}>
      <DialogContent maxWidth={420}>
        <DialogHeader title={request?.title ?? ""} description={request?.description} />
        <DialogBody>
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">{request?.label}</span>
            <Input
              autoFocus
              value={name}
              maxLength={40}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) void submit();
              }}
            />
          </label>
        </DialogBody>
        <DialogFooter>
          <Button variant="subtle" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => void submit()}
            disabled={!name.trim()}
            loading={busy}
          >
            {request?.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type PageHit = {
  id: string;
  title: string;
  icon: PageIconValue;
  kind: "page" | "database" | "base";
};

/** Picks conversations and pages to put in a section of the person's own. */
function AddToSectionDialog({
  section,
  onClose,
}: {
  section: CustomSection | null;
  onClose: () => void;
}) {
  const chat = useOptionalChat();
  const sidebar = useChatSidebar();
  const [q, setQ] = useState("");
  const [pages, setPages] = useState<PageHit[]>([]);
  const key = section ? `section:${section.id}` : "";
  const here = new Set(sidebar?.prefs.placements[key] ?? []);
  useEffect(() => {
    if (section) setQ("");
  }, [section]);
  useEffect(() => {
    const query = q.trim();
    if (!section || !query) {
      setPages([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      apiGet<{
        hits: {
          pageId: string;
          title: string;
          icon: PageIconValue;
          kind: PageHit["kind"];
          row: boolean;
        }[];
      }>(`/api/search?q=${encodeURIComponent(query)}&titleOnly=1&limit=8`)
        .then((res) => {
          if (live)
            setPages(
              res.hits
                .filter((h) => !h.row)
                .map((h) => ({
                  id: h.pageId,
                  title: h.title || "Untitled",
                  icon: h.icon,
                  kind: h.kind,
                })),
            );
        })
        .catch(() => live && setPages([]));
    }, 160);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, section]);
  const query = q.trim().toLowerCase();
  const rooms = sortRooms((chat?.enabled ? (chat.rooms ?? []) : []).filter(listed)).filter(
    (r) => !query || roomLabel(r).toLowerCase().includes(query),
  );
  const toggle = (entry: PlacedEntry) =>
    updateSidebarPrefs((prev) => ({
      placements: placeEntry(prev.placements, entry, here.has(entry) ? null : key, { from: key }),
    }));
  return (
    <Dialog open={!!section} onOpenChange={(o) => !o && onClose()}>
      <DialogContent maxWidth={480}>
        <DialogHeader
          title={`Add to ${section?.name ?? "section"}`}
          description="Conversations move here from wherever they were. Pages are added as shortcuts."
        />
        <div className="border-b border-[var(--border)] px-4 py-2 sm:px-5">
          <label className="easel-chat-search">
            <Search size={15} className="text-[var(--text-tertiary)]" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={chat?.enabled ? "Find conversations and pages" : "Find pages"}
              className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
            />
          </label>
        </div>
        <DialogBody className="max-h-[420px] px-2 py-2 sm:px-2">
          {rooms.length ? <div className="easel-chat-pick-head">Conversations</div> : null}
          {rooms.slice(0, 40).map((room) => {
            const entry: PlacedEntry = `chat:${room.id}`;
            const added = here.has(entry);
            return (
              <button
                key={room.id}
                type="button"
                className={cn("easel-chat-pick-row", added && "is-picked")}
                onClick={() => toggle(entry)}
                aria-pressed={added}
              >
                <RoomIcon room={room} size={15} className="text-[var(--text-tertiary)]" />
                <span className="min-w-0 flex-1 truncate">{roomLabel(room)}</span>
                <span className="easel-chat-pick-state">{added ? "Added" : "Add"}</span>
              </button>
            );
          })}
          {pages.length ? <div className="easel-chat-pick-head">Pages</div> : null}
          {pages.map((page) => {
            const entry: PlacedEntry = `page:${page.id}`;
            const added = here.has(entry);
            return (
              <button
                key={page.id}
                type="button"
                className={cn("easel-chat-pick-row", added && "is-picked")}
                onClick={() => toggle(entry)}
                aria-pressed={added}
              >
                <PageIcon icon={page.icon} kind={page.kind} size={15} />
                <span className="min-w-0 flex-1 truncate">{page.title}</span>
                <span className="easel-chat-pick-state">{added ? "Added" : "Add"}</span>
              </button>
            );
          })}
          {!rooms.length && !pages.length ? (
            <p className="px-3 py-4 text-center text-[13px] text-[var(--text-tertiary)]">
              {query ? "Nothing matches. Type to search pages too." : "Type to find pages."}
            </p>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Menu entries to make a section, for the sidebar's section menus. */
export const newSectionEntry: MenuInput = {
  type: "item",
  label: "New section…",
  icon: <Layers size={15} />,
  onSelect: () => openNewSection(),
};
