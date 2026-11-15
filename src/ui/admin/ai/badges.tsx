import type { AiModelRef } from "@/ai/types";
import { cn } from "@/lib/cn";
import { PriceTag } from "@/ui/ai";

const BADGES: {
  key: keyof Pick<AiModelRef, "tools" | "vision" | "reasoning" | "structured" | "imageOut">;
  label: string;
  title: string;
}[] = [
  { key: "tools", label: "Tools", title: "Can call tools, which every agent needs" },
  { key: "vision", label: "Vision", title: "Reads images" },
  { key: "reasoning", label: "Reasoning", title: "Can think before answering" },
  { key: "structured", label: "JSON", title: "Supports structured output" },
  { key: "imageOut", label: "Image out", title: "Creates images" },
];

/** The capabilities a model has, as small quiet labels. A model with none shows nothing. */
export function CapabilityBadges({ model, className }: { model: AiModelRef; className?: string }) {
  const on = BADGES.filter((b) => model[b.key]);
  if (!on.length) return null;
  return (
    <span className={cn("flex min-w-0 flex-wrap items-center gap-1", className)}>
      {on.map((b) => (
        <span
          key={b.key}
          title={b.title}
          className="inline-flex h-[18px] items-center rounded-[5px] bg-[var(--bg-hover)] px-1.5 text-[11px] font-medium text-[var(--text-secondary)]"
        >
          {b.label}
        </span>
      ))}
    </span>
  );
}

/** The green "Free" label, or nothing for a paid model. */
export function FreeBadge({ model }: { model: AiModelRef }) {
  return model.free ? <PriceTag model={model} className="shrink-0" /> : null;
}
