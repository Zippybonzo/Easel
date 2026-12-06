"use client";

import { cn } from "@/lib/cn";
import { FileText, Table2 } from "@/ui/icons";
import { Icon } from "./icon";

export type PageIconValue =
  | { type: "emoji"; emoji: string }
  | { type: "lucide"; name: string; color?: string }
  | { type: "file"; fileId: string }
  | null
  | undefined;

export function PageIcon({
  icon,
  size = 18,
  kind = "page",
  className,
  fallback = true,
}: {
  icon: PageIconValue;
  size?: number;
  kind?: "page" | "database" | "base";
  className?: string;
  fallback?: boolean;
}) {
  if (!icon) {
    if (!fallback) return null;
    const Fallback = kind === "database" || kind === "base" ? Table2 : FileText;
    return (
      <Fallback size={size} className={cn("shrink-0 text-[var(--text-tertiary)]", className)} />
    );
  }
  if (icon.type === "emoji")
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center justify-center leading-none text-[var(--emoji-ink)]",
          className,
        )}
        style={{ width: size, height: size, fontSize: size * 0.92 }}
      >
        {icon.emoji}
      </span>
    );
  if (icon.type === "lucide")
    return (
      <Icon
        name={icon.name}
        size={size}
        strokeWidth={size >= 32 ? 1.75 : undefined}
        className={cn("shrink-0", className)}
        style={icon.color ? { color: `var(--color-text-${icon.color})` } : undefined}
      />
    );
  return (
    <img
      src={`/api/files/${icon.fileId}?v=thumb`}
      alt=""
      className={cn("shrink-0 rounded-[3px] object-cover", className)}
      style={{ width: size, height: size }}
    />
  );
}
