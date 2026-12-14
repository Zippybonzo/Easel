"use client";

import { cn } from "@/lib/cn";
import { type PersonStatus, liveStatus } from "@/lib/profile";

/** The status as of now: one that has run out is not shown. */
export function useLiveStatus(status: PersonStatus | null | undefined): PersonStatus | null {
  return status
    ? liveStatus({ emoji: status.emoji, text: status.text, until: status.until, mode: status.mode })
    : null;
}

export type PresenceTone = "online" | "busy" | "away" | "offline";

/** What the little dot says: a chosen availability beats whether they happen to be online. */
export function presenceTone(online: boolean, status?: PersonStatus | null): PresenceTone {
  const live = status
    ? liveStatus({ emoji: status.emoji, text: status.text, until: status.until, mode: status.mode })
    : null;
  if (live?.mode === "busy") return "busy";
  if (live?.mode === "away") return "away";
  return online ? "online" : "offline";
}

export const PRESENCE_LABEL: Record<PresenceTone, string> = {
  online: "Online",
  busy: "Busy",
  away: "Away",
  offline: "Offline",
};

/** One line: the emoji and what they're up to. Nothing at all when there's no status. */
export function StatusLine({
  status,
  className,
  emojiOnly,
}: {
  status: PersonStatus | null | undefined;
  className?: string;
  emojiOnly?: boolean;
}) {
  const live = useLiveStatus(status);
  if (!live || (!live.emoji && !live.text)) return null;
  return (
    <span className={cn("easel-status-line", className)} title={live.text ?? undefined}>
      {live.emoji ? (
        <span className="easel-status-emoji" aria-hidden={!!live.text}>
          {live.emoji}
        </span>
      ) : null}
      {!emojiOnly && live.text ? <span className="truncate">{live.text}</span> : null}
    </span>
  );
}
