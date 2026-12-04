"use client";

import { roomLabel } from "@/lib/chat/format";
import type { ChatRoomSummary } from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { useWorkspace } from "@/ui/app/providers";
import { PageChrome } from "@/ui/app/shell";
import { Button } from "@/ui/button";
import { Hash, MessageSquarePlus, Plus, Search } from "@/ui/icons";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { CountPill, RoomIcon } from "./bits";
import { openChatDialog } from "./dialog-host";
import { SearchBox } from "./panels";
import { groupByCategory, sortRooms, useChat } from "./store";

/**
 * Easel Chat's front door: what's unread, your channels and conversations, and search across
 * all of them. The rooms themselves live in the sidebar (the Chat layout), like any other place
 * in Easel; this screen is for when you don't know where to go yet.
 */
export function ChatHome() {
  const chat = useChat();
  const { workspace } = useWorkspace();
  const router = useRouter();
  const rooms = chat.rooms;

  useEffect(() => {
    document.title = `Easel Chat · ${workspace.name}`;
  }, [workspace.name]);

  const visible = (rooms ?? []).filter((r) => !r.hidden);
  const unread = sortRooms(visible.filter((r) => r.unread > 0 && r.notify !== "none")).sort(
    (a, b) => b.mentions - a.mentions,
  );
  const channels = sortRooms(visible.filter((r) => r.kind === "channel"));
  const people = sortRooms(visible.filter((r) => r.kind !== "channel"));
  // Channels under the workspace's categories, as in the sidebar; empty headings are left out.
  const channelGroups = groupByCategory(channels, chat.categories).filter((g) => g.rooms.length);

  return (
    <>
      <PageChrome
        breadcrumbs={[{ id: "chat", title: "Easel Chat", href: chat.href() }]}
        meta={null}
      />
      <div className="easel-chat-home easel-scroll h-full overflow-y-auto">
        <div className="mx-auto w-full max-w-[1040px] px-4 pb-16 pt-8 sm:px-10 sm:pt-12">
          <header className="easel-chat-arrive mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-[28px] font-semibold leading-[1.2] tracking-[-0.01em]">
                Easel Chat
              </h1>
              <p className="mt-1 text-[14px] text-[var(--text-secondary)]">
                Channels, groups and direct messages for {workspace.name}.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="md"
                onClick={() => router.push(`${chat.href()}/search`)}
              >
                <Search size={15} /> Search
              </Button>
              <Button variant="outline" size="md" onClick={() => openChatDialog("browse")}>
                <Hash size={15} /> Browse channels
              </Button>
              <Button variant="outline" size="md" onClick={() => openChatDialog("channel")}>
                <Plus size={15} /> New channel
              </Button>
              <Button variant="primary" size="md" onClick={() => openChatDialog("message")}>
                <MessageSquarePlus size={15} /> New message
              </Button>
            </div>
          </header>

          {rooms === null ? (
            <HomeSkeleton />
          ) : !visible.length ? (
            <Welcome />
          ) : (
            <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
              <div className="flex min-w-0 flex-col gap-8">
                {unread.length ? (
                  <HomeSection title="Unread">
                    <div className="grid gap-2 sm:grid-cols-2">
                      {unread.slice(0, 8).map((r, i) => (
                        <RoomCard
                          key={r.id}
                          room={r}
                          index={i}
                          onOpen={() => router.push(chat.href(r.id))}
                        />
                      ))}
                    </div>
                  </HomeSection>
                ) : (
                  <div className="easel-chat-arrive easel-chat-caughtup">
                    <span className="easel-chat-caughtup-mark" aria-hidden>
                      ✓
                    </span>
                    <div>
                      <div className="text-[14px] font-medium">You’re all caught up</div>
                      <div className="text-[13px] text-[var(--text-secondary)]">
                        Nothing new since you last looked.
                      </div>
                    </div>
                  </div>
                )}
                {channels.length ? (
                  <HomeSection
                    title="Channels"
                    action={{ label: "Browse", onClick: () => openChatDialog("browse") }}
                  >
                    <div className="flex flex-col gap-3">
                      {channelGroups.map((group) => (
                        <div key={group.category?.id ?? "none"}>
                          {group.category && channelGroups.length > 1 ? (
                            <h3 className="mb-1 px-2 text-[12px] font-medium text-[var(--text-secondary)]">
                              {group.category.name}
                            </h3>
                          ) : null}
                          <RoomList
                            rooms={group.rooms}
                            onOpen={(r) => router.push(chat.href(r.id))}
                          />
                        </div>
                      ))}
                    </div>
                  </HomeSection>
                ) : null}
                {people.length ? (
                  <HomeSection
                    title="Direct messages"
                    action={{ label: "New", onClick: () => openChatDialog("message") }}
                  >
                    <RoomList rooms={people} onOpen={(r) => router.push(chat.href(r.id))} />
                  </HomeSection>
                ) : null}
              </div>
              <aside
                className="easel-chat-arrive min-w-0 lg:sticky lg:top-4 lg:self-start"
                style={{ animationDelay: "80ms" }}
              >
                <div className="overflow-hidden rounded-[10px] border border-[var(--border)]">
                  <div className="flex items-center gap-1.5 border-b border-[var(--border)] px-3 py-2 text-[13px] font-medium">
                    <Search size={14} className="text-[var(--text-tertiary)]" /> Search messages
                    <button
                      type="button"
                      onClick={() => router.push(`${chat.href()}/search`)}
                      className="easel-hover ml-auto rounded-[5px] px-1.5 py-0.5 text-[12px] font-normal text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    >
                      Full search
                    </button>
                  </div>
                  <div className="max-h-[520px] overflow-y-auto easel-scroll">
                    <SearchBox
                      onOpen={(hit) => router.push(chat.href(hit.room.id, hit.message.id))}
                    />
                  </div>
                </div>
              </aside>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function HomeSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: { label: string; onClick: () => void };
  children: React.ReactNode;
}) {
  return (
    <section className="easel-chat-arrive">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--text-tertiary)]">
          {title}
        </h2>
        {action ? (
          <button
            type="button"
            onClick={action.onClick}
            className="easel-hover rounded-[5px] px-1.5 py-0.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            {action.label}
          </button>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function RoomCard({
  room,
  onOpen,
  index,
}: { room: ChatRoomSummary; onOpen: () => void; index: number }) {
  const label = roomLabel(room);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="easel-chat-roomcard"
      style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}
    >
      <RoomIcon room={room} size={18} className="text-[var(--text-secondary)]" />
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-[14px] font-semibold">{label}</span>
        <span className="block truncate text-[12px] text-[var(--text-secondary)]">
          {room.mentions
            ? `${room.mentions} mention${room.mentions === 1 ? "" : "s"}`
            : `${room.unread} new message${room.unread === 1 ? "" : "s"}`}
        </span>
      </span>
      <CountPill count={room.mentions || 0} />
      {!room.mentions ? <span className="easel-chat-unread-dot" aria-hidden /> : null}
    </button>
  );
}

function RoomList({
  rooms,
  onOpen,
}: { rooms: ChatRoomSummary[]; onOpen: (r: ChatRoomSummary) => void }) {
  return (
    <div className="flex flex-col">
      {rooms.map((r) => (
        <button
          key={r.id}
          type="button"
          onClick={() => onOpen(r)}
          className={cn("easel-chat-homerow", r.unread > 0 && r.notify !== "none" && "is-unread")}
        >
          <RoomIcon room={r} size={16} className="text-[var(--text-tertiary)]" />
          <span className="truncate">{roomLabel(r)}</span>
          {r.topic ? (
            <span className="hidden truncate text-[12px] text-[var(--text-tertiary)] sm:inline">
              {r.topic}
            </span>
          ) : null}
          <span className="ml-auto flex shrink-0 items-center gap-2">
            {r.lastMessageAt ? (
              <span className="text-[11px] text-[var(--text-tertiary)]">
                {new Date(r.lastMessageAt).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                })}
              </span>
            ) : null}
            <CountPill count={r.mentions} />
          </span>
        </button>
      ))}
    </div>
  );
}

function Welcome() {
  return (
    <div className="easel-chat-welcome easel-chat-arrive">
      <div className="easel-chat-welcome-art" aria-hidden>
        <span>#</span>
        <span>@</span>
        <span>💬</span>
      </div>
      <h2 className="mt-5 text-[20px] font-semibold">Talk where the work is</h2>
      <p className="mt-1.5 max-w-[440px] text-[14px] text-[var(--text-secondary)] [text-wrap:pretty]">
        Make a channel for a project or a team, message someone directly, or start a group. Reply
        inline, react, pin what matters, and bring an agent into the conversation.
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Button variant="primary" onClick={() => openChatDialog("channel")}>
          <Plus size={15} /> Create a channel
        </Button>
        <Button variant="outline" onClick={() => openChatDialog("message")}>
          <MessageSquarePlus size={15} /> Message someone
        </Button>
        <Button variant="subtle" onClick={() => openChatDialog("browse")}>
          Browse channels
        </Button>
      </div>
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-hidden>
      {[0.5, 0.7, 0.4, 0.6].map((w, i) => (
        <div key={i} className="flex items-center gap-3">
          <div className="h-5 w-5 animate-pulse rounded bg-[var(--bg-hover)]" />
          <div
            className="h-3.5 animate-pulse rounded bg-[var(--bg-hover)]"
            style={{ width: `${w * 60}%` }}
          />
        </div>
      ))}
    </div>
  );
}
