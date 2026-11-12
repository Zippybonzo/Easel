"use client";

import { BookMarked, CalendarDays, FileText, Home, LayoutGrid, Star, Users, Zap } from "@/ui/icons";

export const PRESET_ICONS = {
  home: Home,
  star: Star,
  users: Users,
  calendar: CalendarDays,
  grid: LayoutGrid,
  docs: FileText,
  book: BookMarked,
  zap: Zap,
} as const;

export type PresetIconName = keyof typeof PRESET_ICONS;

export function PresetIcon({
  icon,
  name,
  size = 15,
}: {
  icon: string | null;
  name: string;
  size?: number;
}) {
  const Glyph = icon && icon in PRESET_ICONS ? PRESET_ICONS[icon as PresetIconName] : null;
  if (Glyph) return <Glyph size={size} />;
  return (
    <span
      className="flex items-center justify-center font-semibold leading-none"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.75) }}
      aria-hidden
    >
      {(name.trim().slice(0, 1) || "?").toUpperCase()}
    </span>
  );
}
