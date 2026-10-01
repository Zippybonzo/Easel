"use client";

import { notionColors } from "@/lib/colors";
import { Check } from "lucide-react";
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
      className="flex h-[18px] w-[18px] items-center justify-center rounded-[3px] border border-[var(--border-strong)] text-[12px] font-medium"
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
          <span className="flex items-center justify-between">
            {labels[c]}
            {value?.text === c ? <Check size={14} /> : null}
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
              <span className="flex items-center justify-between">
                {labels[c]} background
                {value?.background === c ? <Check size={14} /> : null}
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
    <div className="grid grid-cols-5 gap-1 p-2">
      {notionColors.map((c) => (
        <button
          key={c}
          type="button"
          title={labels[c]}
          onClick={() => onSelect(c)}
          className="flex h-7 items-center justify-center rounded-[8px] transition-transform hover:scale-105"
          style={{ background: `var(--chip-${c})` }}
        >
          {value === c ? <Check size={13} /> : null}
        </button>
      ))}
    </div>
  );
}
