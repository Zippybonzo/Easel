"use client";

import { agentModels, blendedPrice, formatContext, formatTokenPrice } from "@/ai/models";
import { AI_EFFORTS, AI_EFFORT_LABELS, type AiEffort, type AiModelRef } from "@/ai/types";
import { cn } from "@/lib/cn";
import { ModelPicker, PriceTag, ProviderGlyph, modelSpecLine } from "@/ui/ai";
import { Search, X } from "@/ui/icons";
import { Checkbox, Select } from "@/ui/inputs";
import { useMemo, useState } from "react";
import { SettingsNote, SettingsRow, SettingsSection, SettingsTag } from "../primitives";
import type { AiSettingsData, SaveAi } from "./use-ai-settings";

/**
 * A compact multi-select over the granted models, with price and context on every row. "All" is
 * a choice of its own so that an empty list can never be mistaken for "none".
 */
function ModelListField({
  granted,
  value: saved,
  onChange,
  label,
  allLabel,
}: {
  granted: AiModelRef[];
  value: string[];
  onChange: (ids: string[]) => void;
  label: string;
  allLabel: string;
}) {
  const [query, setQuery] = useState("");
  // Ids the platform has since stopped granting (or that cannot run agents) are still in the
  // saved list until the next save. The server ignores them, so the screen must too: counting
  // them would show "3 of 2 selected", and a list of only stale ids would read as "Only these"
  // with nothing ticked while every model is in fact offered.
  const value = useMemo(
    () => saved.filter((id) => granted.some((m) => m.id === id)),
    [saved, granted],
  );
  const all = value.length === 0;
  const chosen = new Set(value);
  const q = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      (q
        ? granted.filter((m) => `${m.name} ${m.providerName} ${m.id}`.toLowerCase().includes(q))
        : granted
      )
        .slice()
        .sort((a, b) => blendedPrice(a) - blendedPrice(b)),
    [granted, q],
  );

  if (!granted.length)
    return <SettingsNote>No model that can use tools has been granted yet.</SettingsNote>;

  const mode = (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex rounded-[6px] bg-[var(--bg-hover)] p-0.5"
    >
      {[
        { id: "all", text: allLabel },
        { id: "some", text: "Only these" },
      ].map((o) => {
        const on = (o.id === "all") === all;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => {
              if (o.id === "all") onChange([]);
              else if (all) onChange(granted.map((m) => m.id));
            }}
            className={cn(
              "easel-hover h-7 rounded-[4px] px-2.5 text-[13px] outline-none focus-visible:shadow-[var(--shadow-focus)]",
              on
                ? "bg-[var(--bg-primary)] font-medium shadow-[var(--shadow-card)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
            )}
          >
            {o.text}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="w-full">
      {mode}
      {all ? (
        <p className="mt-2 text-[13px] text-[var(--text-secondary)]">
          Offers all {granted.length} granted {granted.length === 1 ? "model" : "models"} that can
          use tools. New ones the platform grants appear automatically.
        </p>
      ) : (
        <div className="mt-2 overflow-hidden rounded-[8px] shadow-[inset_0_0_0_1px_var(--border)]">
          {granted.length > 8 ? (
            <label className="flex h-9 items-center gap-2 border-b border-[var(--border)] px-3">
              <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
              <input
                data-bare
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search granted models"
                aria-label="Search granted models"
                className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
              />
              {query ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setQuery("")}
                  className="easel-hover flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
                >
                  <X size={14} />
                </button>
              ) : null}
            </label>
          ) : null}
          <ul className="easel-scroll max-h-[300px] overflow-y-auto" aria-label={label}>
            {shown.map((m) => {
              const on = chosen.has(m.id);
              const last = on && value.length === 1;
              return (
                <li key={m.id} className="border-b border-[var(--border)] last:border-b-0">
                  <label
                    className={cn(
                      "flex min-h-[48px] cursor-pointer items-center gap-3 px-3 py-1.5 hover:bg-[var(--bg-hover)]",
                      last && "cursor-default",
                    )}
                  >
                    <Checkbox
                      checked={on}
                      disabled={last}
                      onCheckedChange={(next) =>
                        onChange(next ? [...value, m.id] : value.filter((x) => x !== m.id))
                      }
                      aria-label={m.name}
                    />
                    <ProviderGlyph provider={m.provider} name={m.providerName} size={24} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[14px]">{m.name}</span>
                        <PriceTag model={m} className="shrink-0" />
                      </span>
                      <span className="block truncate text-[12px] text-[var(--text-tertiary)]">
                        {modelSpecLine(m)}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
            {!shown.length ? (
              <li className="px-3 py-5 text-center text-[13px] text-[var(--text-tertiary)]">
                No granted model matches “{query.trim()}”
              </li>
            ) : null}
          </ul>
          <div className="border-t border-[var(--border)] bg-[var(--bg-sidebar)] px-3 py-1.5 text-[12px] text-[var(--text-secondary)]">
            {value.length} of {granted.length} selected
            {value.length === 1 ? ". At least one stays on." : ""}
          </div>
        </div>
      )}
    </div>
  );
}

export function ModelsSettings({ data, save }: { data: AiSettingsData; save: SaveAi }) {
  const { grant, settings } = data;
  const m = settings.models;
  const granted = grant.models;
  // The same list the server offers when nothing is narrowed, so "All" and "Only these" agree.
  const toolCapable = useMemo(() => agentModels(grant, []), [grant]);
  const agentOffered = useMemo(() => agentModels(grant, m.agent), [grant, m.agent]);
  const customOffered = useMemo(() => agentModels(grant, m.customAgents), [grant, m.customAgents]);
  const textModels = useMemo(() => granted.filter((x) => !x.imageOut), [granted]);
  const imageModels = useMemo(() => granted.filter((x) => x.imageOut), [granted]);

  if (!granted.length)
    return (
      <SettingsSection title="Models">
        <SettingsNote>
          A platform admin chooses which models this workspace can use, and none have been granted
          yet. Once they have, you pick which ones agents and writing tools run on here.
        </SettingsNote>
      </SettingsSection>
    );

  return (
    <>
      <SettingsSection
        title="Granted models"
        description="You can only choose from what the platform admin granted to this workspace."
      >
        <ul className="flex flex-wrap gap-1.5 py-3">
          {granted.map((x) => (
            <li
              key={x.id}
              title={`${modelSpecLine(x)}`}
              className="inline-flex h-6 max-w-[240px] items-center gap-1.5 rounded-[4px] bg-[var(--bg-hover)] pl-1 pr-2 text-[12px]"
            >
              <ProviderGlyph provider={x.provider} name={x.providerName} size={16} />
              <span className="truncate">{x.name}</span>
              {x.free ? (
                <span className="text-[11px] text-[var(--text-tertiary)]">Free</span>
              ) : null}
            </li>
          ))}
        </ul>
        {!toolCapable.length ? (
          <p className="pb-3 text-[13px] text-[var(--danger-text)]">
            None of these can use tools, so Easel Agent and custom agents have nothing to run on.
            Ask the platform admin to add one.
          </p>
        ) : null}
      </SettingsSection>

      <SettingsSection title="Easel Agent" description="Models people can pick from in the agent.">
        <SettingsRow
          stack
          label="Offered models"
          control={
            <ModelListField
              label="Models offered in Easel Agent"
              granted={toolCapable}
              value={m.agent}
              allLabel="All granted"
              onChange={(ids) => void save({ models: { agent: ids } })}
            />
          }
        />
        <SettingsRow
          label="Default model"
          description="What the agent starts with."
          control={
            <ModelPicker
              variant="field"
              className="w-[260px]"
              aria-label="Default model for Easel Agent"
              models={agentOffered}
              value={m.defaultAgent}
              defaultOption={{ label: "Automatic", hint: "The first offered model" }}
              align="end"
              onChange={(id) => void save({ models: { defaultAgent: id } })}
            />
          }
        />
      </SettingsSection>

      <SettingsSection
        title="Custom agents"
        description="Models the agents your team builds can run on."
      >
        <SettingsRow
          stack
          label="Offered models"
          control={
            <ModelListField
              label="Models offered to custom agents"
              granted={toolCapable}
              value={m.customAgents}
              allLabel="All granted"
              onChange={(ids) => void save({ models: { customAgents: ids } })}
            />
          }
        />
        <SettingsRow
          label="Default model"
          description="Used when an agent doesn’t choose its own."
          control={
            <ModelPicker
              variant="field"
              className="w-[260px]"
              aria-label="Default model for custom agents"
              models={customOffered}
              value={m.defaultCustomAgent}
              defaultOption={{ label: "Automatic", hint: "The first offered model" }}
              align="end"
              onChange={(id) => void save({ models: { defaultCustomAgent: id } })}
            />
          }
        />
      </SettingsSection>

      <SettingsSection title="Thinking">
        <SettingsRow
          label="Default effort"
          description="How long reasoning models think before an agent answers. People can change it per message. Higher is slower and costs more; models that can’t reason ignore it."
          control={
            <Select
              aria-label="Default thinking effort"
              value={m.effort}
              options={AI_EFFORTS.map((e) => ({
                value: e,
                label: `${AI_EFFORT_LABELS[e].label} · ${AI_EFFORT_LABELS[e].hint}`,
              }))}
              onValueChange={(v) => void save({ models: { effort: v as AiEffort } })}
            />
          }
        />
      </SettingsSection>

      <SettingsSection title="Quick tasks">
        <SettingsRow
          label="Fast model"
          description="Writing tools, AI blocks, autofill and small helpers. A cheap, quick model keeps these affordable."
          control={
            <ModelPicker
              variant="field"
              className="w-[260px]"
              aria-label="Fast model"
              models={textModels}
              value={m.fast}
              defaultOption={{
                label: "Cheapest granted",
                hint: "Picks the lowest-priced paid model",
              }}
              align="end"
              onChange={(id) => void save({ models: { fast: id } })}
            />
          }
        />
        <SettingsRow
          label="Mail model"
          description="Sorts mail into Auto labels, previews a label while it’s being written, and summarises conversations. Runs on every new email, so price matters; a stronger model sorts subtler labels better."
          control={
            <ModelPicker
              variant="field"
              className="w-[260px]"
              aria-label="Mail model"
              models={textModels}
              value={m.mail}
              defaultOption={{ label: "Same as fast model", hint: "Whatever Fast model uses" }}
              align="end"
              onChange={(id) => void save({ models: { mail: id } })}
            />
          }
        />
        <SettingsRow
          label="Image model"
          description={
            imageModels.length
              ? "Used when someone asks for an image."
              : "No image model has been granted to this workspace."
          }
          control={
            <ModelPicker
              variant="field"
              className="w-[260px]"
              aria-label="Image model"
              models={imageModels}
              value={m.image}
              disabled={!imageModels.length}
              defaultOption={{ label: "Automatic", hint: "The first granted image model" }}
              align="end"
              onChange={(id) => void save({ models: { image: id } })}
            />
          }
        />
      </SettingsSection>
    </>
  );
}
