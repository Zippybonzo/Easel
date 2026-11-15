"use client";

import { useAi } from "@/ai/context";
import { blendedPrice, formatContext, formatTokenPrice } from "@/ai/models";
import type { AiModelRef, AiUnavailableReason } from "@/ai/types";
import { cn } from "@/lib/cn";
import type { ReactNode } from "react";
import { AiMark } from "./mark";

/** "Thinking…" and friends: the working mark beside words a highlight sweeps across. */
export function AiThinking({
  label = "Thinking",
  className,
  mark = true,
}: {
  label?: string;
  className?: string;
  mark?: boolean;
}) {
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 text-[14px]", className)}
      role="status"
      aria-live="polite"
    >
      {mark ? <AiMark size={15} working /> : null}
      <span className="ai-shimmer">{label}…</span>
    </span>
  );
}

const PROVIDER_HUES: Record<string, number> = {
  anthropic: 22,
  openai: 160,
  google: 214,
  "meta-llama": 220,
  mistralai: 28,
  deepseek: 232,
  "x-ai": 0,
  qwen: 262,
  cohere: 340,
  amazon: 36,
  microsoft: 200,
  nvidia: 96,
  perplexity: 186,
  moonshotai: 250,
  "z-ai": 240,
  minimax: 348,
};

const hueOf = (provider: string): number => {
  const known = PROVIDER_HUES[provider];
  if (known !== undefined) return known;
  let hash = 0;
  for (let i = 0; i < provider.length; i++) hash = (hash * 31 + provider.charCodeAt(i)) % 360;
  return hash;
};

/**
 * A monogram tile for a model's maker. Deliberately not the makers' logos: those are their
 * trademarks, and a tinted initial reads just as fast in a list.
 */
export function ProviderGlyph({
  provider,
  name,
  size = 20,
  className,
}: {
  provider: string;
  name?: string;
  size?: number;
  className?: string;
}) {
  const hue = hueOf(provider);
  const letter =
    (name ?? provider)
      .replace(/[^a-z0-9]/gi, "")
      .slice(0, 1)
      .toUpperCase() || "?";
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center font-semibold",
        className,
      )}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.3),
        fontSize: Math.round(size * 0.52),
        lineHeight: 1,
        background: `hsl(${hue} 70% 50% / 0.16)`,
        color: `hsl(${hue} 60% var(--provider-ink, 38%))`,
      }}
    >
      {letter}
    </span>
  );
}

/** Where a model sits from cheap to dear, as one to four marks. Free says "Free". */
export function priceTier(
  model: Pick<AiModelRef, "promptPrice" | "completionPrice" | "free">,
): 0 | 1 | 2 | 3 | 4 {
  if (model.free) return 0;
  const price = blendedPrice(model);
  if (price < 0.5) return 1;
  if (price < 3) return 2;
  if (price < 12) return 3;
  return 4;
}

export function PriceTag({
  model,
  className,
}: {
  model: Pick<AiModelRef, "promptPrice" | "completionPrice" | "free">;
  className?: string;
}) {
  const tier = priceTier(model);
  if (tier === 0)
    return (
      <span
        className={cn(
          "inline-flex h-[18px] items-center rounded-[5px] bg-[var(--chip-green)] px-1.5 text-[11px] font-medium text-[var(--text-primary)]",
          className,
        )}
      >
        Free
      </span>
    );
  return (
    <span
      className={cn(
        "inline-flex items-center text-[12px] tabular-nums tracking-[0.02em]",
        className,
      )}
      title={`${formatTokenPrice(model.promptPrice)} in · ${formatTokenPrice(model.completionPrice)} out, per million tokens`}
    >
      <span className="text-[var(--text-secondary)]">{"$".repeat(tier)}</span>
      <span className="text-[var(--text-quaternary)]">{"$".repeat(4 - tier)}</span>
    </span>
  );
}

/** "$0.039", "$0.15": the estimated price of one generated image. */
export const formatImagePrice = (dollars: number): string =>
  `$${dollars.toFixed(dollars < 0.1 ? 3 : 2)}`;

/** "200K context · $3.00 in · $15.00 out": the one-line spec under a model's name. */
export function modelSpecLine(model: AiModelRef): string {
  const parts = [`${formatContext(model.contextLength)} context`];
  if (model.free) parts.push("Free");
  else if (model.imageOut && model.imagePrice && !model.tools)
    parts.push(`about ${formatImagePrice(model.imagePrice)} per image`);
  else
    parts.push(
      `${formatTokenPrice(model.promptPrice)} in`,
      `${formatTokenPrice(model.completionPrice)} out`,
    );
  return parts.join(" · ");
}

const REASONS: Record<AiUnavailableReason, { title: string; body: string; admin?: string }> = {
  not_configured: {
    title: "AI isn’t set up yet",
    body: "This Easel doesn’t have an AI provider connected.",
    admin: "A platform admin can add an OpenRouter key to turn it on.",
  },
  platform_off: {
    title: "AI is turned off",
    body: "AI is switched off across this Easel for now.",
  },
  workspace_off: {
    title: "AI isn’t on for this workspace",
    body: "A platform admin decides which workspaces get AI.",
  },
  no_models: {
    title: "No models chosen yet",
    body: "AI is on, but no models have been picked for this workspace.",
  },
  role: {
    title: "AI is limited to admins here",
    body: "Your workspace admins have kept AI to themselves for now.",
  },
  over_budget: {
    title: "This month’s AI budget is used up",
    body: "It resets on the 1st. A platform admin can raise the limit sooner.",
  },
};

/** The quiet card shown where an AI feature would be, when it can’t be used. */
export function AiUnavailable({
  reason,
  action,
  className,
}: {
  reason?: AiUnavailableReason | null;
  action?: ReactNode;
  className?: string;
}) {
  const ai = useAi();
  const key = reason ?? ai.reason ?? "workspace_off";
  const copy = REASONS[key];
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-2 rounded-[12px] px-6 py-8 text-center",
        className,
      )}
    >
      <AiMark size={28} tone="violet" className="opacity-60" />
      <div className="text-[14px] font-medium text-[var(--text-primary)]">{copy.title}</div>
      <p className="max-w-[320px] text-[13px] leading-[1.5] text-[var(--text-secondary)]">
        {copy.body}
        {copy.admin ? ` ${copy.admin}` : ""}
      </p>
      {action}
    </div>
  );
}
