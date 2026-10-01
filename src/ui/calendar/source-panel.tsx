"use client";

import { cn } from "@/lib/cn";
import { Input, Select } from "@/ui/inputs";
import { PageIcon } from "@/ui/page-icon";
import { Check } from "lucide-react";
import { useState } from "react";
import { MAX_SELECTED_SOURCES, colorFor } from "./model";

export type SourceDatabase = {
  id: string;
  title: string;
  icon: unknown;
  properties: { id: string; name: string; type: string }[];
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
    <div className="flex flex-col gap-1">
      <div className="px-2 pb-1 text-[12px] font-medium text-[var(--text-tertiary)]">Calendars</div>
      {databases.length > 8 ? (
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter"
          className="mb-1 h-7"
        />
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
            className="easel-hover group flex min-h-[30px] items-center gap-2 rounded-[8px] px-2 hover:bg-[var(--bg-hover)]"
          >
            <button
              type="button"
              role="checkbox"
              aria-checked={isChecked}
              aria-label={database.title}
              disabled={disabled}
              onClick={() => onToggle(database.id)}
              className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left disabled:opacity-40"
            >
              <span
                className={cn(
                  "easel-hover flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border",
                )}
                style={{
                  borderColor: `var(--color-text-${color})`,
                  background: isChecked ? `var(--color-text-${color})` : "transparent",
                }}
              >
                {isChecked ? <Check size={11} strokeWidth={3} className="text-white" /> : null}
              </span>
              <PageIcon icon={database.icon as never} size={14} kind="database" />
              <span className="truncate text-[14px]">{database.title}</span>
            </button>
            {database.properties.length > 1 ? (
              <Select
                className="h-6 max-w-[96px] px-1 text-[12px] text-[var(--text-tertiary)]"
                value={propertyId}
                onValueChange={(id) => onPick(database.id, id)}
                options={database.properties.map((p) => ({ value: p.id, label: p.name }))}
              />
            ) : null}
          </div>
        );
      })}
      {atCap ? (
        <div className="px-2 pt-1 text-[12px] text-[var(--text-tertiary)]">
          You can show up to {MAX_SELECTED_SOURCES} calendars at once.
        </div>
      ) : null}
    </div>
  );
}
