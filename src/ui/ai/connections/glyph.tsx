"use client";

import { cn } from "@/lib/cn";
import { Plug, Wrench } from "@/ui/icons";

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
          ? { background: `oklch(0.93 0.05 ${hue})`, color: `oklch(0.42 0.12 ${hue})` }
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

export function StatusDot({ status }: { status: "ok" | "error" | "unchecked"; enabled?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block h-2 w-2 shrink-0 rounded-full",
        status === "ok"
          ? "bg-[var(--color-text-green)]"
          : status === "error"
            ? "bg-[var(--danger)]"
            : "bg-[var(--text-quaternary)]",
      )}
    />
  );
}

export const statusText = (c: { status: "ok" | "error" | "unchecked"; enabled: boolean }) =>
  !c.enabled
    ? "Off"
    : c.status === "ok"
      ? "Connected"
      : c.status === "error"
        ? "Needs attention"
        : "Not checked yet";
