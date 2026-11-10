import { Table2 } from "@/ui/icons";
import type { BaseSummary } from "../types";

const COLORS = ["blue", "green", "orange", "purple", "pink", "yellow", "red", "brown"];

export function baseColor(base: Pick<BaseSummary, "id" | "color">): string {
  if (base.color && COLORS.includes(base.color)) return base.color;
  let h = 0;
  for (const ch of base.id) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return COLORS[Math.abs(h) % COLORS.length]!;
}

/** A base's icon: its emoji, or a tinted table glyph. */
export function BaseBadge({
  base,
  size = 20,
}: { base: Pick<BaseSummary, "id" | "icon" | "color">; size?: number }) {
  const color = baseColor(base);
  if (base.icon)
    return (
      <span
        className="flex shrink-0 items-center justify-center"
        style={{ width: size, height: size, fontSize: size * 0.8, lineHeight: 1 }}
      >
        {base.icon}
      </span>
    );
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-[6px]"
      style={{
        width: size,
        height: size,
        background: `var(--color-bg-${color})`,
        color: `var(--color-text-${color})`,
      }}
    >
      <Table2 size={Math.round(size * 0.62)} />
    </span>
  );
}
