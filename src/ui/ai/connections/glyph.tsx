"use client";

import { cn } from "@/lib/cn";
import { HubBadge } from "@/ui/ai/hub/kit";
import { Plug, Wrench } from "@/ui/icons";
import type { ReactNode } from "react";

const HUES: Record<string, number> = {
  github: 250,
  linear: 262,
  atlassian: 214,
  slack: 330,
  google_drive: 140,
  notion: 30,
  sentry: 345,
};

/** A tinted tile for a preset. Initials, not the providers’ logos, which are theirs. */
export function PresetGlyph({
  preset,
  name,
  size = 32,
  className,
}: { preset: string | null; name: string; size?: number; className?: string }) {
  const hue = preset ? HUES[preset] : undefined;
  const Fallback = preset === "http_tool" ? Wrench : Plug;
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-[9px] font-semibold",
        hue === undefined && "bg-[var(--bg-hover)] text-[var(--text-secondary)]",
        className,
      )}
      style={{
        width: size,
        height: size,
        fontSize: size * 0.42,
        ...(hue !== undefined
          ? {
              // Mixed from the theme's own ink, so the tile follows light and dark.
              background: `color-mix(in oklch, oklch(0.62 0.14 ${hue}) 16%, transparent)`,
              color: `color-mix(in oklch, oklch(0.62 0.14 ${hue}) 65%, var(--text-primary))`,
            }
          : {}),
      }}
    >
      {hue !== undefined ? (
        name.charAt(0).toUpperCase()
      ) : (
        <Fallback size={Math.round(size * 0.5)} />
      )}
    </span>
  );
}

type Status = { status: "ok" | "error" | "unchecked"; enabled: boolean };

/** A connection’s state as a hub badge: Working, Needs attention, Off or Not checked yet. */
export function StatusBadge({ c }: { c: Status }) {
  if (!c.enabled) return <HubBadge tone="off">Off</HubBadge>;
  if (c.status === "ok") return <HubBadge tone="working">Working</HubBadge>;
  if (c.status === "error") return <HubBadge tone="attention">Needs attention</HubBadge>;
  return <HubBadge tone="neutral">Not checked yet</HubBadge>;
}

/** The host of an address, for a quiet second line: `api.githubcopilot.com`. */
export function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * Meta for a `HubRow` that also has hover actions: it steps aside while the actions show (and
 * on touch screens, where they always show), so the two never print over each other.
 */
export function RowMeta({ children }: { children: ReactNode }) {
  return (
    <span className="flex items-center gap-2 transition-opacity duration-[var(--dur-hover)] [li:focus-within_&]:opacity-0 [li:hover_&]:opacity-0 [@media(pointer:coarse)]:hidden">
      {children}
    </span>
  );
}
