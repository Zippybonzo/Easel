"use client";

import { cn } from "@/lib/cn";
import { chipTextVar, chipVar } from "@/lib/colors";
import type { LabelDTO } from "@/lib/mail/types";
import { avatarColor, initialsOf } from "@/lib/mail/ui";
import { Sparkles, X } from "@/ui/icons";

/** A letter avatar whose colour never changes for the same address. */
export function SenderAvatar({
  name,
  address,
  size = 28,
  className,
}: { name: string; address: string; size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold text-white",
        className,
      )}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(9, Math.round(size * 0.4)),
        background: avatarColor(address.toLowerCase() || name),
      }}
    >
      {initialsOf(name, address)}
    </span>
  );
}

export function LabelChip({
  label,
  auto,
  onRemove,
  className,
}: {
  label: Pick<LabelDTO, "name" | "color">;
  /** The AI filed this one: it wears a small sparkle. */
  auto?: boolean;
  onRemove?: () => void;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-[20px] max-w-[160px] shrink-0 items-center gap-1 rounded-[4px] px-1.5 text-[12px] leading-none",
        className,
      )}
      style={{ background: chipVar(label.color), color: chipTextVar(label.color) }}
    >
      {auto ? (
        <Sparkles size={10} className="shrink-0 opacity-70" aria-label="Filed by AI" />
      ) : null}
      <span className="truncate">{label.name}</span>
      {onRemove ? (
        <button
          type="button"
          aria-label={`Remove ${label.name}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="-mr-0.5 rounded-[3px] opacity-60 hover:opacity-100"
        >
          <X size={11} />
        </button>
      ) : null}
    </span>
  );
}

export function ColorDot({ color, size = 8 }: { color: string; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-block shrink-0 rounded-full"
      style={{
        width: size,
        height: size,
        background: `var(--color-text-${color === "default" ? "gray" : color}, ${avatarColor(color)})`,
      }}
    />
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-[20px] min-w-[20px] items-center justify-center rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-secondary)] px-1 font-sans text-[11px] text-[var(--text-secondary)]">
      {children}
    </kbd>
  );
}
