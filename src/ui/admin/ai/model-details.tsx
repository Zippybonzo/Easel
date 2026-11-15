"use client";

import { formatContext, formatTokenPrice } from "@/ai/models";
import type { AiCatalogModel } from "@/ai/types";
import { cn } from "@/lib/cn";
import { ProviderGlyph } from "@/ui/ai";
import { Button } from "@/ui/button";
import { Check, ChevronLeft, Copy, Plus, TriangleAlert, X } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import type { ReactNode } from "react";
import { CapabilityBadges, FreeBadge } from "./badges";
import {
  daysUntil,
  estimateCosts,
  formatDollars,
  imageCost,
  modalityList,
  parameterList,
} from "./catalog-logic";

const longDate = (iso: string): string => {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "UTC",
      });
};

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-[var(--border)] px-4 py-3.5 first:border-t-0">
      <h4 className="mb-2 text-[12px] font-medium text-[var(--text-tertiary)]">{title}</h4>
      {children}
    </section>
  );
}

function Line({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-[3px] text-[14px]">
      <dt className="min-w-0 text-[var(--text-secondary)]">
        {label}
        {hint ? (
          <span className="block text-[12px] text-[var(--text-tertiary)]">{hint}</span>
        ) : null}
      </dt>
      <dd className="shrink-0 text-right tabular-nums">{value}</dd>
    </div>
  );
}

/**
 * Everything about one model: what it costs on every line, what it can do, and what typical
 * use costs with the assumptions spelled out.
 */
export function ModelDetails({
  model,
  onClose,
  selection,
  className,
}: {
  model: AiCatalogModel;
  onClose: () => void;
  /** In selection mode: whether the model is picked, and a way to change that. */
  selection?: { selected: boolean; onToggle: () => void; atLimit: boolean };
  className?: string;
}) {
  const { toast } = useToast();
  const left = daysUntil(model.expiresAt);
  const perImage = imageCost(model);
  const estimates = estimateCosts(model);
  const params = parameterList(model.supportedParameters);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(model.id);
      toast("Model id copied");
    } catch {
      toast("Could not copy. Select the id and copy it yourself.", { tone: "error" });
    }
  };

  return (
    <article
      aria-label={`${model.name} details`}
      className={cn("flex min-h-0 flex-col bg-[var(--bg-primary)]", className)}
    >
      <header className="flex items-start gap-3 border-b border-[var(--border)] px-4 py-3">
        <button
          type="button"
          onClick={onClose}
          aria-label="Back to the list"
          className="easel-hover -ml-1.5 mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)] lg:hidden"
        >
          <ChevronLeft size={16} />
        </button>
        <ProviderGlyph provider={model.provider} name={model.providerName} size={36} />
        <div className="min-w-0 flex-1">
          <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[16px] font-semibold leading-[22px] [overflow-wrap:anywhere]">
            {model.name}
            <FreeBadge model={model} />
          </h3>
          <div className="text-[13px] text-[var(--text-secondary)]">{model.providerName}</div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="easel-hover hidden h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)] lg:flex"
        >
          <X size={16} />
        </button>
      </header>

      <div className="easel-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {selection ? (
          <div className="border-b border-[var(--border)] px-4 py-3">
            <Button
              variant={selection.selected ? "outline" : "primary"}
              className="w-full"
              disabled={!selection.selected && selection.atLimit}
              onClick={selection.onToggle}
            >
              {selection.selected ? <Check size={14} /> : <Plus size={14} />}
              {selection.selected ? "Selected. Click to remove" : "Add to selection"}
            </Button>
          </div>
        ) : null}

        {left !== null ? (
          <div
            role="status"
            className="mx-4 mt-3 flex gap-2 rounded-[10px] bg-[var(--color-bg-orange)] px-3 py-2.5 text-[13px] leading-[18px] text-[var(--text-primary)]"
          >
            <TriangleAlert size={15} className="mt-px shrink-0" aria-hidden />
            <span>
              <span className="font-medium">
                {left <= 0 ? "This model has been retired." : "This model is being retired."}
              </span>{" "}
              {left <= 0
                ? `It stopped being offered on ${longDate(model.expiresAt!)}.`
                : `It stops being offered on ${longDate(model.expiresAt!)} (${left === 1 ? "tomorrow" : `in ${left} days`}). Pick a replacement before then.`}
            </span>
          </div>
        ) : null}

        {model.description ? (
          <Block title="About">
            <p className="text-[14px] leading-[21px] text-[var(--text-primary)] [text-wrap:pretty]">
              {model.description}
            </p>
          </Block>
        ) : null}

        <Block title="Can do">
          <CapabilityBadges model={model} className="mb-2" />
          <ul className="space-y-1 text-[13px] leading-[18px] text-[var(--text-secondary)]">
            <li>
              {model.tools
                ? "Calls tools, so it can run Easel Agent and custom agents."
                : "Cannot call tools, so it cannot run agents. It still works for writing tools, AI blocks and autofill."}
            </li>
            {model.vision ? <li>Reads images you give it.</li> : null}
            {model.imageOut ? <li>Creates images.</li> : null}
            {model.reasoning ? <li>Can think through a problem before it answers.</li> : null}
            {model.structured ? <li>Can answer in a strict JSON shape.</li> : null}
          </ul>
        </Block>

        <Block title="Price">
          <dl>
            {model.free ? (
              <Line
                label="Cost"
                value="Free"
                hint="Free models are rate limited and can be slow at busy times."
              />
            ) : (
              <>
                <Line label="Input" value={`${formatTokenPrice(model.promptPrice)} / M tokens`} />
                <Line
                  label="Output"
                  value={`${formatTokenPrice(model.completionPrice)} / M tokens`}
                />
              </>
            )}
            {model.cacheReadPrice !== null && !model.free ? (
              <Line
                label="Cached input"
                hint="Text it has already seen in the same conversation"
                value={`${formatTokenPrice(model.cacheReadPrice)} / M tokens`}
              />
            ) : null}
            {model.imageOut && model.imagePrice ? (
              <Line
                label="Image output"
                hint={
                  model.imagePrice > 1 ? `About ${formatDollars(perImage)} per image` : undefined
                }
                value={
                  model.imagePrice > 1
                    ? `${formatTokenPrice(model.imagePrice)} / M tokens`
                    : `${formatDollars(model.imagePrice)} per image`
                }
              />
            ) : null}
            {model.webSearchPrice ? (
              <Line
                label="Web search"
                hint="Only when search is switched on for a request"
                value={`${formatDollars(model.webSearchPrice * 1000)} / 1,000 searches`}
              />
            ) : null}
          </dl>
          <p className="mt-1 text-[12px] leading-[17px] text-[var(--text-tertiary)]">
            A million tokens is roughly 750,000 words. Prices are OpenRouter's list prices and are
            what the workspace is charged.
          </p>
        </Block>

        <Block title="What typical use costs">
          <dl>
            {estimates.map((e) => (
              <Line
                key={e.id}
                label={e.label}
                hint={e.assumption || undefined}
                value={<span className="font-medium">{formatDollars(e.dollars)}</span>}
              />
            ))}
          </dl>
          <p className="mt-1 text-[12px] leading-[17px] text-[var(--text-tertiary)]">
            An estimate from list prices and the sizes above. Real use varies with page length, and
            reasoning or cached tokens are not counted.
          </p>
        </Block>

        <Block title="Limits and formats">
          <dl>
            <Line
              label="Context window"
              value={`${formatContext(model.contextLength)} tokens`}
              hint={
                model.contextLength
                  ? `About ${Math.round((model.contextLength * 0.75) / 1000).toLocaleString("en-US")},000 words`
                  : undefined
              }
            />
            <Line
              label="Longest answer"
              value={model.maxOutput ? `${formatContext(model.maxOutput)} tokens` : "Not stated"}
            />
            <Line label="Reads" value={modalityList(model.inputModalities)} />
            <Line label="Writes" value={modalityList(model.outputModalities)} />
            <Line
              label="Moderation"
              value={model.moderated ? "Filtered by provider" : "Not filtered"}
            />
            <Line
              label="Knowledge cutoff"
              value={model.knowledgeCutoff ? longDate(model.knowledgeCutoff) : "Not stated"}
            />
            {model.created ? (
              <Line
                label="Released"
                value={longDate(new Date(model.created * 1000).toISOString())}
              />
            ) : null}
          </dl>
        </Block>

        {params.length ? (
          <Block title="Supports">
            <ul className="flex flex-wrap gap-1.5">
              {params.map((p) => (
                <li
                  key={p}
                  className="inline-flex h-[22px] items-center rounded-[6px] bg-[var(--bg-hover)] px-2 text-[12px] text-[var(--text-secondary)]"
                >
                  {p}
                </li>
              ))}
            </ul>
          </Block>
        ) : null}

        <Block title="Model id">
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 select-all break-all rounded-[6px] bg-[var(--bg-hover)] px-2 py-1 font-mono text-[12px] leading-[18px] text-[var(--text-secondary)]">
              {model.id}
            </code>
            <Button size="sm" variant="outline" onClick={copy} aria-label="Copy model id">
              <Copy size={14} />
              Copy
            </Button>
          </div>
        </Block>
      </div>
    </article>
  );
}
