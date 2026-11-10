"use client";

import { cn } from "@/lib/cn";
import { notionColors } from "@/lib/colors";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Icon } from "@/ui/icon";
import {
  ArrowDownUp,
  Download,
  EyeOff,
  Filter,
  Layers,
  Palette,
  Plus,
  Search,
  Trash2,
  Upload,
  WrapText,
  X,
} from "@/ui/icons";
import { Select, Switch } from "@/ui/inputs";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useEffect, useState } from "react";
import { countConditions } from "../filter-eval";
import type { BaseField, BaseTable, ColorRule, ViewConfig } from "../types";
import { FilterEditor } from "./filter-editor";
import { FIELD_META } from "./meta";

const tool = (on: boolean) =>
  cn(
    "easel-hover flex h-7 shrink-0 items-center gap-1.5 rounded-[8px] px-2 text-[13px] hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-hover)]",
    on ? "bg-[var(--accent-bg)] text-[var(--accent)]" : "text-[var(--text-secondary)]",
  );

export function Toolbar({
  table,
  fields,
  config,
  onConfig,
  search,
  onSearch,
  canEdit,
  showGridTools,
  exportHref,
  onImport,
}: {
  table: BaseTable;
  fields: BaseField[];
  config: ViewConfig;
  onConfig: (patch: Partial<ViewConfig>) => void;
  search: string;
  onSearch: (s: string) => void;
  canEdit: boolean;
  showGridTools: boolean;
  exportHref: string;
  onImport: (() => void) | null;
}) {
  const hidden = new Set(config.hidden ?? []);
  const filters = countConditions(config.filter);
  const sorts = config.sorts ?? [];
  const sortable = fields.filter((f) => f.type !== "formula" && f.type !== "button");
  const colorOn = !!config.colorBySelect || !!config.colorRules?.length;
  const [searchOpen, setSearchOpen] = useState(!!search);
  const [draft, setDraft] = useState(search);
  useEffect(() => {
    const t = setTimeout(() => onSearch(draft), 250);
    return () => clearTimeout(t);
  }, [draft]);

  return (
    <div className="flex h-11 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-[var(--border)] px-3 [scrollbar-width:none]">
      {showGridTools ? (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className={tool(hidden.size > 0)}>
              <EyeOff size={15} />
              {hidden.size
                ? `${hidden.size} hidden field${hidden.size === 1 ? "" : "s"}`
                : "Hide fields"}
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-[280px] p-1">
            <div className="easel-scroll max-h-[340px] overflow-y-auto">
              {fields.map((f) => (
                <label
                  key={f.id}
                  className="flex h-[30px] items-center gap-2 rounded-[8px] px-2 text-[14px] hover:bg-[var(--bg-hover)]"
                >
                  <Icon
                    name={FIELD_META[f.type].icon}
                    size={14}
                    className="text-[var(--text-tertiary)]"
                  />
                  <span className="flex-1 truncate">{f.name}</span>
                  <Switch
                    checked={!hidden.has(f.id)}
                    disabled={f.id === table.primaryFieldId}
                    onCheckedChange={(on) =>
                      onConfig({
                        hidden: on ? [...hidden].filter((x) => x !== f.id) : [...hidden, f.id],
                      })
                    }
                  />
                </label>
              ))}
            </div>
            <div className="flex gap-1 border-t border-[var(--border)] p-1">
              <Button
                size="sm"
                variant="subtle"
                className="flex-1"
                onClick={() =>
                  onConfig({
                    hidden: fields.filter((f) => f.id !== table.primaryFieldId).map((f) => f.id),
                  })
                }
              >
                Hide all
              </Button>
              <Button
                size="sm"
                variant="subtle"
                className="flex-1"
                onClick={() => onConfig({ hidden: [] })}
              >
                Show all
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      ) : null}
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className={tool(filters > 0)}>
            <Filter size={15} />
            {filters ? `Filtered by ${filters}` : "Filter"}
          </button>
        </PopoverTrigger>
        <PopoverContent className="p-0">
          <FilterEditor
            fields={fields}
            value={config.filter ?? null}
            onChange={(filter) => onConfig({ filter })}
          />
        </PopoverContent>
      </Popover>
      {showGridTools ? (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className={tool(!!config.groupBy)}>
              <Layers size={15} />
              {config.groupBy
                ? `Grouped by ${fields.find((f) => f.id === config.groupBy?.fieldId)?.name ?? "field"}`
                : "Group"}
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-[340px] p-3">
            {config.groupBy ? (
              <div className="flex items-center gap-1.5">
                <Select
                  value={config.groupBy.fieldId}
                  onValueChange={(fieldId) =>
                    onConfig({ groupBy: { ...config.groupBy!, fieldId } })
                  }
                  options={sortable.map((f) => ({ value: f.id, label: f.name }))}
                  className="h-7 flex-1 shadow-[inset_0_0_0_1px_var(--border)]"
                />
                <Select
                  value={config.groupBy.dir}
                  onValueChange={(dir) =>
                    onConfig({ groupBy: { ...config.groupBy!, dir: dir as "asc" | "desc" } })
                  }
                  options={[
                    { value: "asc", label: "First → last" },
                    { value: "desc", label: "Last → first" },
                  ]}
                  className="h-7 w-[130px] shadow-[inset_0_0_0_1px_var(--border)]"
                />
                <Button
                  size="iconSm"
                  variant="subtle"
                  aria-label="Remove grouping"
                  onClick={() => onConfig({ groupBy: null })}
                >
                  <X size={14} />
                </Button>
              </div>
            ) : (
              <>
                <p className="mb-2 text-[13px] text-[var(--text-tertiary)]">
                  Group records by a field
                </p>
                <div className="easel-scroll max-h-[260px] overflow-y-auto">
                  {sortable.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => onConfig({ groupBy: { fieldId: f.id, dir: "asc" } })}
                      className="easel-hover flex h-[30px] w-full items-center gap-2 rounded-[8px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)]"
                    >
                      <Icon
                        name={FIELD_META[f.type].icon}
                        size={14}
                        className="text-[var(--text-tertiary)]"
                      />
                      {f.name}
                    </button>
                  ))}
                </div>
              </>
            )}
          </PopoverContent>
        </Popover>
      ) : null}
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className={tool(sorts.length > 0)}>
            <ArrowDownUp size={15} />
            {sorts.length
              ? `Sorted by ${sorts.length} field${sorts.length === 1 ? "" : "s"}`
              : "Sort"}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-[380px] p-3">
          <div className="flex flex-col gap-1.5">
            {sorts.map((s, i) => (
              <div key={`${s.fieldId}${i}`} className="flex items-center gap-1.5">
                <Select
                  value={s.fieldId}
                  onValueChange={(fieldId) =>
                    onConfig({ sorts: sorts.map((x, j) => (j === i ? { ...x, fieldId } : x)) })
                  }
                  options={sortable.map((f) => ({ value: f.id, label: f.name }))}
                  className="h-7 flex-1 shadow-[inset_0_0_0_1px_var(--border)]"
                />
                <Select
                  value={s.dir}
                  onValueChange={(dir) =>
                    onConfig({
                      sorts: sorts.map((x, j) =>
                        j === i ? { ...x, dir: dir as "asc" | "desc" } : x,
                      ),
                    })
                  }
                  options={[
                    { value: "asc", label: "Ascending" },
                    { value: "desc", label: "Descending" },
                  ]}
                  className="h-7 w-[120px] shadow-[inset_0_0_0_1px_var(--border)]"
                />
                <Button
                  size="iconSm"
                  variant="subtle"
                  aria-label="Remove sort"
                  onClick={() => onConfig({ sorts: sorts.filter((_, j) => j !== i) })}
                >
                  <X size={14} />
                </Button>
              </div>
            ))}
          </div>
          {!sorts.length ? (
            <p className="mb-2 text-[13px] text-[var(--text-tertiary)]">
              No sorts applied to this view
            </p>
          ) : null}
          {sorts.length < 10 ? (
            <Button
              size="sm"
              variant="subtle"
              className="mt-2"
              onClick={() => {
                const next = sortable.find((f) => !sorts.some((s) => s.fieldId === f.id));
                if (next) onConfig({ sorts: [...sorts, { fieldId: next.id, dir: "asc" }] });
              }}
            >
              <Plus size={14} /> Add sort
            </Button>
          ) : null}
        </PopoverContent>
      </Popover>
      {showGridTools ? (
        <>
          <ColorPopover fields={fields} config={config} onConfig={onConfig} on={colorOn} />
          <Menu modal={false}>
            <MenuTrigger asChild>
              <button type="button" className={tool(false)} aria-label="Row height">
                <WrapText size={15} />
              </button>
            </MenuTrigger>
            <MenuContent>
              <MenuRadioGroup
                value={config.rowHeight ?? "short"}
                onValueChange={(v) => onConfig({ rowHeight: v as ViewConfig["rowHeight"] })}
              >
                <MenuRadioItem value="short">Short</MenuRadioItem>
                <MenuRadioItem value="medium">Medium</MenuRadioItem>
                <MenuRadioItem value="tall">Tall</MenuRadioItem>
                <MenuRadioItem value="extra">Extra tall</MenuRadioItem>
              </MenuRadioGroup>
            </MenuContent>
          </Menu>
        </>
      ) : null}
      <div className="ml-auto flex items-center gap-0.5 pl-2">
        {searchOpen ? (
          <div className="flex h-7 items-center gap-1 rounded-[8px] px-2 shadow-[inset_0_0_0_1px_var(--border)]">
            <Search size={14} className="text-[var(--text-tertiary)]" />
            <input
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setDraft("");
                  setSearchOpen(false);
                }
              }}
              placeholder="Search this view"
              className="w-[160px] bg-transparent text-[13px] outline-none"
            />
            <button
              type="button"
              aria-label="Close search"
              onClick={() => {
                setDraft("");
                setSearchOpen(false);
              }}
            >
              <X size={13} className="text-[var(--text-tertiary)]" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={tool(false)}
            aria-label="Search"
            onClick={() => setSearchOpen(true)}
          >
            <Search size={15} />
          </button>
        )}
        {onImport && canEdit ? (
          <button type="button" className={tool(false)} onClick={onImport}>
            <Upload size={15} /> Import
          </button>
        ) : null}
        <a href={exportHref} className={tool(false)} download>
          <Download size={15} /> Export
        </a>
      </div>
    </div>
  );
}

function ColorPopover({
  fields,
  config,
  onConfig,
  on,
}: {
  fields: BaseField[];
  config: ViewConfig;
  onConfig: (p: Partial<ViewConfig>) => void;
  on: boolean;
}) {
  const selects = fields.filter((f) => f.type === "single_select");
  const rules = config.colorRules ?? [];
  const mode = config.colorBySelect ? "select" : rules.length ? "rules" : "none";
  const colors = notionColors.filter((c) => c !== "default");
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={tool(on)}>
          <Palette size={15} /> Colour
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(680px,calc(100vw-32px))] p-3">
        <div className="mb-3 flex gap-1">
          {(["none", "select", "rules"] as const).map((m) => (
            <Button
              key={m}
              size="sm"
              variant={mode === m ? "softPrimary" : "subtle"}
              disabled={m === "select" && !selects.length}
              onClick={() => {
                if (m === "none") onConfig({ colorBySelect: null, colorRules: [] });
                if (m === "select")
                  onConfig({ colorBySelect: selects[0]?.id ?? null, colorRules: [] });
                if (m === "rules")
                  onConfig({
                    colorBySelect: null,
                    colorRules: rules.length
                      ? rules
                      : [
                          {
                            id: `r${Date.now()}`,
                            color: "red",
                            filter: { op: "and", conditions: [] },
                          },
                        ],
                  });
              }}
            >
              {m === "none" ? "No colour" : m === "select" ? "By select field" : "By conditions"}
            </Button>
          ))}
        </div>
        {mode === "select" ? (
          <Select
            value={config.colorBySelect ?? ""}
            onValueChange={(v) => onConfig({ colorBySelect: v })}
            options={selects.map((f) => ({ value: f.id, label: f.name }))}
            className="h-7 w-full shadow-[inset_0_0_0_1px_var(--border)]"
          />
        ) : null}
        {mode === "rules" ? (
          <div className="flex flex-col gap-2">
            {rules.map((rule, i) => (
              <div key={rule.id} className="rounded-[10px] border border-[var(--border)]">
                <div className="flex items-center gap-1 border-b border-[var(--border)] px-2 py-1.5">
                  {colors.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={c}
                      onClick={() =>
                        onConfig({
                          colorRules: rules.map((r, j) => (j === i ? { ...r, color: c } : r)),
                        })
                      }
                      className={cn(
                        "h-5 w-5 rounded-full",
                        rule.color === c && "ring-2 ring-[var(--accent)] ring-offset-1",
                      )}
                      style={{ background: `var(--color-text-${c})` }}
                    />
                  ))}
                  <Button
                    size="iconSm"
                    variant="subtle"
                    className="ml-auto"
                    aria-label="Remove rule"
                    onClick={() => onConfig({ colorRules: rules.filter((_, j) => j !== i) })}
                  >
                    <Trash2 size={13} />
                  </Button>
                </div>
                <FilterEditor
                  fields={fields}
                  value={rule.filter.conditions.length ? rule.filter : null}
                  empty="Add a condition for records to colour"
                  onChange={(filter) =>
                    onConfig({
                      colorRules: rules.map((r, j) =>
                        j === i
                          ? ({ ...r, filter: filter ?? { op: "and", conditions: [] } } as ColorRule)
                          : r,
                      ),
                    })
                  }
                />
              </div>
            ))}
            <Button
              size="sm"
              variant="subtle"
              className="self-start"
              onClick={() =>
                onConfig({
                  colorRules: [
                    ...rules,
                    {
                      id: `r${Date.now()}`,
                      color: colors[rules.length % colors.length]!,
                      filter: { op: "and", conditions: [] },
                    },
                  ],
                })
              }
            >
              <Plus size={14} /> Add colour rule
            </Button>
          </div>
        ) : null}
        {mode === "none" ? (
          <p className="text-[13px] text-[var(--text-tertiary)]">
            Colour records by a select field or by conditions you choose.
          </p>
        ) : null}
        {mode === "select" ? (
          <div className="mt-2 flex flex-wrap gap-1">
            {fields
              .find((f) => f.id === config.colorBySelect)
              ?.config.options?.map((o) => (
                <Chip key={o.id} color={o.color}>
                  {o.name}
                </Chip>
              ))}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
