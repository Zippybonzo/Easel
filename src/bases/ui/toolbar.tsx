"use client";

import { cn } from "@/lib/cn";
import { notionColors } from "@/lib/colors";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Icon } from "@/ui/icon";
import {
  ArrowDownUp,
  Combine,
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
import {
  Menu,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Tooltip } from "@/ui/tooltip";
import { type ReactNode, useEffect, useState } from "react";
import { countConditions } from "../filter-eval";
import type { BaseField, BaseTable, ColorRule, ViewConfig } from "../types";
import { FilterEditor, boxedSelectClass } from "./filter-editor";
import { FIELD_META } from "./meta";

const tool = (on: boolean) =>
  cn(
    "easel-hover flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] px-2 text-[13px]",
    on
      ? "bg-[var(--accent-bg)] text-[var(--accent)] hover:bg-[rgba(35,131,226,0.18)] data-[state=open]:bg-[rgba(35,131,226,0.18)]"
      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)]",
  );

/** A tool with no label: square, like every other icon button. */
const iconTool = cn(tool(false), "w-7 justify-center px-0");

const sectionLabelClass =
  "flex h-[26px] items-center px-2 text-[12px] font-medium text-[var(--text-tertiary)]";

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
  onQuery,
  leading,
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
  /** Opens the query dialog: find records across tables, or fill fields from a match. */
  onQuery?: () => void;
  /** Drawn before the tools, in the same row: the view switcher on the base screen. */
  leading?: ReactNode;
}) {
  const hidden = new Set(config.hidden ?? []);
  const filters = countConditions(config.filter);
  const sorts = config.sorts ?? [];
  const sortable = fields.filter((f) => f.type !== "button");
  const hideable = fields.filter((f) => f.id !== table.primaryFieldId);
  const nextSort = sortable.find((f) => !sorts.some((s) => s.fieldId === f.id));
  const colorOn = !!config.colorBySelect || !!config.colorRules?.length;
  const [searchOpen, setSearchOpen] = useState(!!search);
  const [draft, setDraft] = useState(search);
  useEffect(() => {
    const t = setTimeout(() => onSearch(draft), 250);
    return () => clearTimeout(t);
  }, [draft]);

  return (
    <div className="flex h-11 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-[var(--border)] px-3 [scrollbar-width:none]">
      {leading}
      {showGridTools ? (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className={tool(hidden.size > 0)}>
              <EyeOff size={14} aria-hidden />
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
                  className={cn(
                    "easel-hover flex h-[30px] items-center gap-2 rounded-[8px] px-2 text-[14px]",
                    f.id === table.primaryFieldId
                      ? "text-[var(--text-secondary)]"
                      : "cursor-pointer hover:bg-[var(--bg-hover)]",
                  )}
                >
                  <Icon
                    name={FIELD_META[f.type].icon}
                    size={14}
                    className="shrink-0 text-[var(--text-tertiary)]"
                  />
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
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
            <div className="mt-1 flex gap-1 border-t border-[var(--border)] pt-1">
              <Button
                size="sm"
                variant="subtle"
                className="flex-1"
                disabled={hideable.every((f) => hidden.has(f.id))}
                onClick={() => onConfig({ hidden: hideable.map((f) => f.id) })}
              >
                Hide all
              </Button>
              <Button
                size="sm"
                variant="subtle"
                className="flex-1"
                disabled={hidden.size === 0}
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
            <Filter size={14} aria-hidden />
            {filters ? `${filters} filter${filters === 1 ? "" : "s"}` : "Filter"}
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
              <Layers size={14} aria-hidden />
              {config.groupBy ? (
                <span className="max-w-[220px] truncate">
                  Grouped by{" "}
                  {fields.find((f) => f.id === config.groupBy?.fieldId)?.name ?? "a deleted field"}
                </span>
              ) : (
                "Group"
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-[340px] p-1">
            {config.groupBy ? (
              <div className="flex items-center gap-1.5 p-2">
                <Select
                  value={config.groupBy.fieldId}
                  onValueChange={(fieldId) =>
                    onConfig({ groupBy: { ...config.groupBy!, fieldId } })
                  }
                  options={sortable.map((f) => ({ value: f.id, label: f.name }))}
                  className={cn(boxedSelectClass, "flex-1")}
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
                  className={cn(boxedSelectClass, "w-[130px] shrink-0")}
                />
                <Tooltip label="Remove grouping">
                  <Button
                    size="iconSm"
                    variant="subtle"
                    aria-label="Remove grouping"
                    onClick={() => onConfig({ groupBy: null })}
                  >
                    <X size={14} />
                  </Button>
                </Tooltip>
              </div>
            ) : (
              <>
                <p className={sectionLabelClass}>Group records by</p>
                <div className="easel-scroll max-h-[260px] overflow-y-auto">
                  {sortable.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => onConfig({ groupBy: { fieldId: f.id, dir: "asc" } })}
                      className="easel-hover flex h-[30px] w-full items-center gap-2 rounded-[8px] px-2 text-left text-[14px] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
                    >
                      <Icon
                        name={FIELD_META[f.type].icon}
                        size={14}
                        className="shrink-0 text-[var(--text-tertiary)]"
                      />
                      <span className="min-w-0 flex-1 truncate">{f.name}</span>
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
            <ArrowDownUp size={14} aria-hidden />
            {sorts.length
              ? `Sorted by ${sorts.length} field${sorts.length === 1 ? "" : "s"}`
              : "Sort"}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-[380px] p-3">
          <div className={cn("flex flex-col gap-1.5", !sorts.length && "hidden")}>
            {sorts.map((s, i) => (
              <div key={`${s.fieldId}${i}`} className="flex items-center gap-1.5">
                <Select
                  value={s.fieldId}
                  onValueChange={(fieldId) =>
                    onConfig({ sorts: sorts.map((x, j) => (j === i ? { ...x, fieldId } : x)) })
                  }
                  options={sortable.map((f) => ({ value: f.id, label: f.name }))}
                  className={cn(boxedSelectClass, "flex-1")}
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
                  className={cn(boxedSelectClass, "w-[130px] shrink-0")}
                />
                <Tooltip label="Remove sort">
                  <Button
                    size="iconSm"
                    variant="subtle"
                    aria-label="Remove sort"
                    onClick={() => onConfig({ sorts: sorts.filter((_, j) => j !== i) })}
                  >
                    <X size={14} />
                  </Button>
                </Tooltip>
              </div>
            ))}
          </div>
          {!sorts.length ? (
            <p className="text-[13px] text-[var(--text-secondary)]">
              No sorts yet. Records show in the order they were added.
            </p>
          ) : null}
          {sorts.length < 10 && nextSort ? (
            <Button
              size="sm"
              variant="subtle"
              className="mt-2"
              onClick={() => onConfig({ sorts: [...sorts, { fieldId: nextSort.id, dir: "asc" }] })}
            >
              <Plus size={14} aria-hidden /> Add a sort
            </Button>
          ) : null}
        </PopoverContent>
      </Popover>
      {showGridTools ? (
        <>
          <ColorPopover fields={fields} config={config} onConfig={onConfig} on={colorOn} />
          <Menu modal={false}>
            <Tooltip label="Row height">
              <MenuTrigger asChild>
                <button type="button" className={iconTool} aria-label="Row height">
                  <WrapText size={15} />
                </button>
              </MenuTrigger>
            </Tooltip>
            <MenuContent>
              <MenuLabel>Row height</MenuLabel>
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
      <div className="ml-auto flex shrink-0 items-center gap-0.5 pl-2">
        {searchOpen ? (
          <div className="flex h-7 items-center gap-1.5 rounded-[8px] bg-[var(--bg-input)] pl-2 pr-1 shadow-[inset_0_0_0_1px_var(--border)] focus-within:shadow-[var(--shadow-focus)]">
            <Search size={14} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
            <input
              autoFocus
              data-bare
              value={draft}
              aria-label="Search this view"
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => {
                if (!draft) setSearchOpen(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setDraft("");
                  setSearchOpen(false);
                }
              }}
              placeholder="Search this view"
              className="w-[160px] min-w-0 bg-transparent text-[13px] outline-none placeholder:text-[var(--text-tertiary)] max-sm:w-[110px]"
            />
            <button
              type="button"
              aria-label="Clear search"
              className="easel-hover flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
              onClick={() => {
                setDraft("");
                setSearchOpen(false);
              }}
            >
              <X size={14} />
            </button>
          </div>
        ) : (
          <Tooltip label="Search this view">
            <button
              type="button"
              className={iconTool}
              aria-label="Search this view"
              onClick={() => setSearchOpen(true)}
            >
              <Search size={15} />
            </button>
          </Tooltip>
        )}
        {onQuery ? (
          <Tooltip
            label="Query"
            description="Find records across tables, or fill fields from a match"
          >
            <button type="button" className={tool(false)} onClick={onQuery}>
              <Combine size={14} aria-hidden /> Query
            </button>
          </Tooltip>
        ) : null}
        {onImport && canEdit ? (
          <button type="button" className={tool(false)} onClick={onImport}>
            <Upload size={14} aria-hidden /> Import
          </button>
        ) : null}
        <a href={exportHref} className={tool(false)} download>
          <Download size={14} aria-hidden /> Export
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
          <Palette size={14} aria-hidden /> Colour
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(680px,calc(100vw-32px))] p-3">
        <div className="mb-3 flex flex-wrap gap-1">
          {(["none", "select", "rules"] as const).map((m) => (
            <Button
              key={m}
              size="sm"
              variant={mode === m ? "softPrimary" : "subtle"}
              aria-pressed={mode === m}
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
            className={cn(boxedSelectClass, "w-full")}
          />
        ) : null}
        {mode === "rules" ? (
          <div className="flex flex-col gap-2">
            {rules.map((rule, i) => (
              <div key={rule.id} className="rounded-[8px] border border-[var(--border)]">
                <div className="flex items-center gap-1.5 border-b border-[var(--border)] px-2 py-1.5">
                  {colors.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`${c[0]?.toUpperCase()}${c.slice(1)}`}
                      aria-pressed={rule.color === c}
                      onClick={() =>
                        onConfig({
                          colorRules: rules.map((r, j) => (j === i ? { ...r, color: c } : r)),
                        })
                      }
                      className={cn(
                        "easel-press h-[18px] w-[18px] shrink-0 rounded-full",
                        rule.color === c &&
                          "ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--bg-primary)]",
                      )}
                      style={{ background: `var(--color-text-${c})` }}
                    />
                  ))}
                  <Button
                    size="iconSm"
                    variant="subtle"
                    className="ml-auto"
                    aria-label="Remove colour rule"
                    onClick={() => onConfig({ colorRules: rules.filter((_, j) => j !== i) })}
                  >
                    <Trash2 size={14} />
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
              <Plus size={14} aria-hidden /> Add a colour rule
            </Button>
          </div>
        ) : null}
        {mode === "none" ? (
          <p className="text-[13px] text-[var(--text-secondary)] [text-wrap:pretty]">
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
