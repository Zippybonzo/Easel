"use client";

import { BOT_AGENT_ID } from "@/lib/chat/automations";
import type { ChatAgent, ChatPerson, ChatRoomSummary } from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { AgentAvatar, EaselAgentFace } from "@/ui/ai/agent-avatar";
import { Avatar } from "@/ui/avatar";
import { Hash, Lock, Zap } from "@/ui/icons";

/** A room's mark: `#` (or a lock) for channels, faces for DMs and groups. */
export function RoomIcon({
  room,
  size = 16,
  className,
}: {
  room: Pick<ChatRoomSummary, "kind" | "visibility" | "icon" | "members" | "name">;
  size?: number;
  className?: string;
}) {
  if (room.kind === "channel") {
    if (room.icon && !room.icon.startsWith("lucide:"))
      return (
        <span
          className={cn("inline-flex shrink-0 items-center justify-center leading-none", className)}
          style={{ width: size, height: size, fontSize: Math.round(size * 0.9) }}
          aria-hidden
        >
          {room.icon}
        </span>
      );
    const Glyph = room.visibility === "private" ? Lock : Hash;
    return <Glyph size={size} className={cn("shrink-0", className)} aria-hidden />;
  }
  const [a, b] = room.members;
  if (room.kind === "dm" || !b) {
    return a ? (
      <Avatar name={a.name} src={a.avatarUrl} userId={a.id} size={size + 4} className={className} />
    ) : (
      <span
        className={cn("inline-block shrink-0 rounded-full bg-[var(--bg-active)]", className)}
        style={{ width: size + 4, height: size + 4 }}
      />
    );
  }
  const s = Math.round((size + 4) * 0.72);
  return (
    <span
      className={cn("relative inline-block shrink-0", className)}
      style={{ width: size + 4, height: size + 4 }}
      aria-hidden
    >
      <Avatar
        name={a!.name}
        src={a!.avatarUrl}
        userId={a!.id}
        size={s}
        className="absolute left-0 top-0"
      />
      <Avatar
        name={b.name}
        src={b.avatarUrl}
        userId={b.id}
        size={s}
        ring
        className="absolute bottom-0 right-0"
      />
    </span>
  );
}

export function AuthorAvatar({
  person,
  agent,
  size = 36,
  working,
}: {
  person?: ChatPerson;
  agent?: ChatAgent | null;
  size?: number;
  working?: boolean;
}) {
  if (agent?.id === BOT_AGENT_ID)
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-full bg-[var(--accent-bg)] text-[var(--accent-text)]"
        style={{ width: size, height: size }}
        aria-hidden
      >
        <Zap size={Math.round(size * 0.5)} />
      </span>
    );
  if (agent)
    return agent.id === "easel" ? (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-full bg-[var(--bg-hover)] text-[var(--text-primary)]"
        style={{ width: size, height: size }}
      >
        <EaselAgentFace size={Math.round(size * 0.78)} working={working} />
      </span>
    ) : (
      <AgentAvatar icon={agent.icon} seed={agent.id} size={size} />
    );
  return (
    <Avatar
      name={person?.name ?? "Someone"}
      src={person?.avatarUrl}
      userId={person?.id}
      size={size}
    />
  );
}

export function AgentBadge({ label = "Agent" }: { label?: string }) {
  return (
    <span className="rounded-[4px] bg-[var(--accent-bg)] px-1 py-px text-[10px] font-semibold uppercase tracking-[0.04em] text-[var(--accent-text)]">
      {label}
    </span>
  );
}

export function TypingDots({ className }: { className?: string }) {
  return (
    <span className={cn("easel-chat-typing", className)} aria-hidden>
      <i />
      <i />
      <i />
    </span>
  );
}

/** "3" or "9+", in the accent pill the sidebar uses for mentions. */
export function CountPill({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span className={cn("easel-chat-pill", className)} aria-label={`${count} unread`}>
      {count > 99 ? "99+" : count}
    </span>
  );
}
