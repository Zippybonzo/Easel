"use client";

import { Check } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
import { useState } from "react";
import { MAX_SELECTED_SOURCES, colorFor } from "./model";

export type SourceDatabase = {
  id: string;
  title: string;
  icon: unknown;
  properties: { id: string; name: string; type: string }[];
  optIn?: boolean;
};

export function SourcePanel({
  databases,
  checked,
  picked,
  onToggle,
  onPick,
}: {
  databases: SourceDatabase[];
  checked: Set<string>;
  picked: Record<string, string>;
  onToggle: (databaseId: string) => void;
  onPick: (databaseId: string, propertyId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const atCap = checked.size >= MAX_SELECTED_SOURCES;
  const shown = query.trim()
    ? databases.filter((d) => d.title.toLowerCase().includes(query.trim().toLowerCase()))
    : databases;

  return (
    <div className="flex flex-col gap-px">
      <div className="flex h-7 items-center px-2 text-[12px] font-medium text-[var(--text-tertiary)]">
        Calendars
      </div>
      {databases.length > 8 ? (
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Filter calendars"
          placeholder="Filter calendars"
          className="mb-1"
        />
      ) : null}
      {!shown.length ? (
        <div className="px-2 py-1.5 text-[13px] text-[var(--text-secondary)]">
          No calendars match “{query.trim()}”
        </div>
      ) : null}
      {shown.map((database) => {
        const isChecked = checked.has(database.id);
        const color = colorFor(database.id);
        const propertyId =
          picked[database.id] && database.properties.some((p) => p.id === picked[database.id])
            ? picked[database.id]!
            : database.properties[0]!.id;
        const disabled = !isChecked && atCap;
        return (
          <div
            key={database.id}
            className="easel-hover flex min-h-[30px] items-center gap-1 rounded-[6px] pl-2 pr-1 hover:bg-[var(--bg-hover)]"
          >
            <button
              type="button"
              role="checkbox"
              aria-checked={isChecked}
              aria-label={database.title}
              disabled={disabled}
              onClick={() => onToggle(database.id)}
              className="flex min-h-[30px] min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span
                className="easel-hover flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border"
                style={{
                  borderColor: `var(--color-text-${color})`,
                  background: isChecked ? `var(--color-text-${color})` : "transparent",
                }}
              >
                {isChecked ? (
                  <Check size={12} strokeWidth={3} className="easel-fade text-white" aria-hidden />
                ) : null}
              </span>
              <PageIcon icon={database.icon as never} size={16} kind="database" />
              <span className="truncate text-[14px]">{database.title || "Untitled"}</span>
            </button>
            {database.properties.length > 1 ? (
              <Select
                className="h-6 max-w-[96px] shrink-0 px-1.5 text-[12px] text-[var(--text-secondary)]"
                value={propertyId}
                onValueChange={(id) => onPick(database.id, id)}
                options={database.properties.map((p) => ({ value: p.id, label: p.name }))}
              />
            ) : null}
          </div>
        );
      })}
      {atCap ? (
        <div className="px-2 pt-1.5 text-[12px] leading-[16px] text-[var(--text-secondary)] [text-wrap:pretty]">
          You can show up to {MAX_SELECTED_SOURCES} calendars at once. Untick one to add another.
        </div>
      ) : null}
    </div>
  );
}
