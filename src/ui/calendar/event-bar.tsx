"use client";

import { cn } from "@/lib/cn";
import { PageContextMenu } from "@/ui/app/page-actions";
import { PageIcon } from "@/ui/page-icon";
import type { CSSProperties, DragEvent } from "react";
import { type CalendarEventDTO, colorFor, formatTime } from "./model";

export const chipStyle = (databaseId: string): CSSProperties => {
  const color = colorFor(databaseId);
  return {
    background: `var(--color-bg-${color})`,
    borderLeft: `3px solid var(--color-text-${color})`,
  };
};

export function EventBar({
  event,
  showTime,
  continuesBefore,
  continuesAfter,
  onOpen,
  onDragStart,
  style,
}: {
  event: CalendarEventDTO;
  showTime?: boolean;
  continuesBefore?: boolean;
  continuesAfter?: boolean;
  onOpen: (event: CalendarEventDTO) => void;
  onDragStart?: (e: DragEvent<HTMLButtonElement>, event: CalendarEventDTO) => void;
  style?: CSSProperties;
}) {
  return (
    <PageContextMenu page={{ id: event.id, title: event.title, icon: event.icon }} linksOnly>
      <button
        type="button"
        draggable={event.canEdit}
        onDragStart={(e) => onDragStart?.(e, event)}
        onClick={() => onOpen(event)}
        title={event.title}
        className={cn(
          "flex h-[22px] transition-[filter] duration-[var(--dur-hover)] ease-[var(--ease-out)] min-w-0 items-center gap-1 px-1.5 max-sm:px-1 text-left text-[12px] text-[var(--text-primary)] hover:brightness-95 active:brightness-90",
          event.canEdit && "cursor-grab active:cursor-grabbing",
          continuesBefore ? "rounded-l-none" : "rounded-l-[4px]",
          continuesAfter ? "rounded-r-none" : "rounded-r-[4px]",
        )}
        style={{
          ...chipStyle(event.databaseId),
          // The stripe marks where an event starts, so a bar carried over from last week has none.
          ...(continuesBefore ? { borderLeftColor: "transparent" } : null),
          ...style,
        }}
      >
        {/* On a phone a day is about 50px wide, so the title keeps the room. */}
        <PageIcon icon={event.icon as never} size={12} fallback={false} className="max-sm:hidden" />
        {showTime && !event.allDay ? (
          <span className="shrink-0 tabular-nums text-[var(--text-secondary)] max-sm:hidden">
            {formatTime(event.start)}
          </span>
        ) : null}
        <span className="truncate">{event.title || "Untitled"}</span>
      </button>
    </PageContextMenu>
  );
}
