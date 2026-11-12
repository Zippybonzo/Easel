"use client";

import { cn } from "@/lib/cn";
import { notionColors } from "@/lib/colors";
import { Check } from "@/ui/icons";
import { MenuItem, MenuLabel, MenuSeparator } from "./menu";

const labels: Record<string, string> = {
  default: "Default",
  gray: "Gray",
  brown: "Brown",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
  red: "Red",
};

export function ColorSwatch({ color, kind }: { color: string; kind: "text" | "bg" }) {
  return (
    <span
      aria-hidden
      className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[4px] border border-[var(--border-strong)] text-[12px] font-medium leading-none"
      style={
        kind === "text"
          ? { color: `var(--color-text-${color})` }
          : { background: `var(--color-bg-${color})` }
      }
    >
      A
    </span>
  );
}

export function ColorMenuItems({
  value,
  onSelect,
  includeBackground = true,
}: {
  value?: { text?: string; background?: string };
  onSelect: (patch: { text?: string; background?: string }) => void;
  includeBackground?: boolean;
}) {
  return (
    <>
      <MenuLabel>Color</MenuLabel>
      {notionColors.map((c) => (
        <MenuItem
          key={`text-${c}`}
          icon={<ColorSwatch color={c} kind="text" />}
          onSelect={() => onSelect({ text: c })}
        >
          <span className="flex items-center justify-between gap-2">
            <span className="truncate">{labels[c]}</span>
            {value?.text === c ? (
              <Check
                size={14}
                className="shrink-0 text-[var(--text-secondary)]"
                aria-label="Selected"
              />
            ) : null}
          </span>
        </MenuItem>
      ))}
      {includeBackground ? (
        <>
          <MenuSeparator />
          <MenuLabel>Background</MenuLabel>
          {notionColors.map((c) => (
            <MenuItem
              key={`bg-${c}`}
              icon={<ColorSwatch color={c} kind="bg" />}
              onSelect={() => onSelect({ background: c })}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="truncate">{labels[c]} background</span>
                {value?.background === c ? (
                  <Check
                    size={14}
                    className="shrink-0 text-[var(--text-secondary)]"
                    aria-label="Selected"
                  />
                ) : null}
              </span>
            </MenuItem>
          ))}
        </>
      ) : null}
    </>
  );
}

export function ColorGrid({
  value,
  onSelect,
}: {
  value?: string;
  onSelect: (color: string) => void;
}) {
  return (
    <div className="grid grid-cols-5 gap-1.5 p-2">
      {notionColors.map((c) => (
        <button
          key={c}
          type="button"
          title={labels[c]}
          aria-label={labels[c]}
          aria-pressed={value === c}
          onClick={() => onSelect(c)}
          className={cn(
            "easel-hover easel-press flex h-7 items-center justify-center rounded-[8px] border text-[var(--text-primary)] hover:border-[var(--text-tertiary)]",
            value === c ? "border-[var(--text-secondary)]" : "border-[var(--border)]",
          )}
          style={{ background: `var(--chip-${c})` }}
        >
          {value === c ? <Check size={14} aria-hidden /> : null}
        </button>
      ))}
    </div>
  );
}
