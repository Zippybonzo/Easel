"use client";

import { blendedPrice } from "@/ai/models";
import type { AiModelRef } from "@/ai/types";
import { cn } from "@/lib/cn";
import { Check, ChevronDown, Search } from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { PriceTag, ProviderGlyph, modelSpecLine } from "./parts";

/**
 * Picks one model from a short list (the models an admin has offered). Used under the agent's
 * prompt, in agent settings and in the workspace's AI settings, so a model looks and is chosen
 * the same way everywhere. The full catalog browser for platform admins is a different, larger
 * thing (src/ui/admin/ai).
 */

export type ModelPickerProps = {
  models: AiModelRef[];
  /** Null selects `defaultOption` when there is one. */
  value: string | null;
  onChange: (id: string | null) => void;
  /** Adds a first row that stands for "whatever the workspace default is". */
  defaultOption?: { label: string; hint?: string };
  /** "chip" is the small trigger under a prompt; "field" fills a settings row. */
  variant?: "chip" | "field";
  align?: "start" | "center" | "end";
  side?: "top" | "bottom";
  disabled?: boolean;
  /** Replaces the trigger entirely. */
  children?: ReactNode;
  className?: string;
  "aria-label"?: string;
};

export function ModelPicker({
  models,
  value,
  onChange,
  defaultOption,
  variant = "chip",
  align = "start",
  side,
  disabled,
  children,
  className,
  "aria-label": ariaLabel = "Model",
}: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const selected = models.find((m) => m.id === value) ?? null;
  // A value that is no longer offered (a model dropped from the grant or the shortlist) reads as
  // the default, which is what the server does with it, so that row is the ticked one.
  const current = selected?.id ?? null;
  const searchable = models.length > 7;

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? models.filter((m) => `${m.name} ${m.providerName} ${m.id}`.toLowerCase().includes(q))
      : models;
    // Grouped by maker, makers ordered by their cheapest model so the list opens on the
    // everyday choices rather than the flagship.
    const groups = new Map<string, AiModelRef[]>();
    for (const m of filtered) {
      const list = groups.get(m.providerName) ?? [];
      list.push(m);
      groups.set(m.providerName, list);
    }
    return [...groups.entries()]
      .map(([provider, list]) => ({
        provider,
        models: [...list].sort((a, b) => blendedPrice(a) - blendedPrice(b)),
      }))
      .sort((a, b) => a.provider.localeCompare(b.provider));
  }, [models, query]);

  const flat = useMemo(() => {
    const out: (AiModelRef | null)[] = [];
    if (defaultOption && !query.trim()) out.push(null);
    for (const group of rows) out.push(...group.models);
    return out;
  }, [rows, defaultOption, query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const index = flat.findIndex((m) => (m?.id ?? null) === current);
    setActive(Math.max(0, index));
  }, [open]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (model: AiModelRef | null) => {
    onChange(model?.id ?? null);
    setOpen(false);
  };

  const trigger =
    children ??
    (variant === "chip" ? (
      <button
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        className={cn(
          "easel-hover flex h-7 max-w-[200px] items-center gap-1 rounded-[6px] px-1.5 text-[12.5px] text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)] disabled:opacity-50 data-[state=open]:bg-[var(--bg-hover)]",
          className,
        )}
      >
        <span className="truncate">
          {selected?.name ?? defaultOption?.label ?? "Choose a model"}
        </span>
        <ChevronDown size={12} className="shrink-0 opacity-60" />
      </button>
    ) : (
      <button
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        className={cn(
          "easel-hover flex h-8 w-full min-w-0 items-center gap-2 rounded-[6px] bg-[var(--bg-input)] px-2 text-left text-[14px] outline-none shadow-[inset_0_0_0_1px_var(--border-strong)] hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)] disabled:opacity-50",
          className,
        )}
      >
        {selected ? (
          <ProviderGlyph provider={selected.provider} name={selected.providerName} size={18} />
        ) : null}
        <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]">
          {selected?.name ?? defaultOption?.label ?? "Choose a model"}
        </span>
        <ChevronDown size={14} className="shrink-0 text-[var(--text-tertiary)]" />
      </button>
    ));

  let index = -1;
  const row = (model: AiModelRef | null) => {
    index++;
    const i = index;
    const isSelected = (model?.id ?? null) === current;
    return (
      <div
        key={model?.id ?? "__default"}
        id={`${uid}-${i}`}
        role="option"
        aria-selected={isSelected}
        data-index={i}
        data-highlighted={active === i || undefined}
        onMouseMove={() => setActive(i)}
        onClick={() => choose(model)}
        className={cn(
          "easel-row-hover flex cursor-pointer items-center gap-2.5 rounded-[6px] px-2 py-1.5",
          active === i && "bg-[var(--bg-hover)]",
        )}
      >
        {model ? (
          <ProviderGlyph provider={model.provider} name={model.providerName} size={22} />
        ) : (
          <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[5px] bg-[var(--bg-hover)] text-[11px] font-semibold text-[var(--text-secondary)]">
            A
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[14px] text-[var(--text-primary)]">
              {model?.name ?? defaultOption?.label}
            </span>
            {model ? <PriceTag model={model} className="shrink-0" /> : null}
          </span>
          <span className="block truncate text-[12px] text-[var(--text-tertiary)]">
            {model ? modelSpecLine(model) : defaultOption?.hint}
          </span>
        </span>
        {isSelected ? <Check size={14} className="shrink-0 text-[var(--text-primary)]" /> : null}
      </div>
    );
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align={align}
        side={side}
        className="w-[320px] p-0"
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setActive((a) => Math.min(flat.length - 1, a + 1));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (event.key === "Enter") {
            event.preventDefault();
            const model = flat[active];
            if (model !== undefined) choose(model);
          }
        }}
      >
        {searchable ? (
          <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
            <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
            <input
              autoFocus
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              placeholder="Search models"
              aria-label="Search models"
              aria-controls={`${uid}-list`}
              aria-activedescendant={
                flat.length ? `${uid}-${Math.min(active, flat.length - 1)}` : undefined
              }
              className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
            />
          </div>
        ) : null}
        <div
          ref={listRef}
          id={`${uid}-list`}
          role="listbox"
          aria-label={ariaLabel}
          aria-activedescendant={
            !searchable && flat.length ? `${uid}-${Math.min(active, flat.length - 1)}` : undefined
          }
          tabIndex={searchable ? -1 : 0}
          className="easel-scroll max-h-[340px] overflow-y-auto overscroll-contain p-1 outline-none"
        >
          {defaultOption && !query.trim() ? row(null) : null}
          {rows.map((group) => (
            <div key={group.provider}>
              <div className="px-2 pt-2 pb-1 text-[12px] font-medium text-[var(--text-tertiary)]">
                {group.provider}
              </div>
              {group.models.map((model) => row(model))}
            </div>
          ))}
          {!flat.length ? (
            <div className="px-3 py-6 text-center text-[13px] text-[var(--text-tertiary)]">
              No models match “{query.trim()}”
            </div>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
