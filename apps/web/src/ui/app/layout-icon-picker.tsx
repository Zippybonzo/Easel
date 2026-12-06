"use client";

import { cn } from "@/lib/cn";
import { IconPicker, teamspaceIconToValue, teamspaceValueToString } from "@/ui/emoji-picker";
import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { PRESET_ICONS, PresetIcon, type PresetIconName } from "./sidebar-preset-icon";

/** The original eight icons stand in as the picker's value until a new one is chosen. */
const toValue = (icon: string | null) =>
  icon && icon in PRESET_ICONS ? null : teamspaceIconToValue(icon);

/**
 * The button beside a layout's name: opens the full icon picker (every icon, or an emoji) rather
 * than a short fixed list. Used wherever a layout is edited.
 */
export function LayoutIconButton({
  icon,
  name,
  onChange,
  className,
}: {
  icon: string | null;
  name: string;
  onChange: (icon: string | null) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const pick = (next: string | null) => {
    onChange(next);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Layout icon"
          className={cn(
            "easel-hover flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border)] outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)] data-[state=open]:bg-[var(--bg-hover)]",
            className,
          )}
        >
          <PresetIcon icon={icon} name={name} size={16} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={6} className="w-[min(360px,calc(100vw-24px))] p-0">
        <IconPicker
          value={toValue(icon)}
          allowedTabs={["Icons", "Emoji"]}
          onChange={(picked) => pick(teamspaceValueToString(picked))}
          onRemove={icon ? () => pick(null) : undefined}
        />
      </PopoverContent>
    </Popover>
  );
}

export type { PresetIconName };
