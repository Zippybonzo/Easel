"use client";

import { TeamspaceIconDisplay } from "@/ui/emoji-picker";
import {
  BookMarked,
  CalendarDays,
  FileText,
  Home,
  LayoutGrid,
  MessageSquare,
  Star,
  Users,
  Zap,
} from "@/ui/icons";

export const PRESET_ICONS = {
  home: Home,
  star: Star,
  users: Users,
  calendar: CalendarDays,
  grid: LayoutGrid,
  docs: FileText,
  book: BookMarked,
  zap: Zap,
  chat: MessageSquare,
} as const;

export type PresetIconName = keyof typeof PRESET_ICONS;

/**
 * A layout's icon is stored as a string: one of the original keys above ("home", "star", …), or
 * what the icon picker gives (`lucide:<name>[:<colour>]` or an emoji), the same as a teamspace's.
 */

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
  if (icon)
    return (
      <span
        className="flex shrink-0 items-center justify-center"
        style={{ width: size, height: size }}
        aria-hidden
      >
        <TeamspaceIconDisplay icon={icon} size={size} />
      </span>
    );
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
