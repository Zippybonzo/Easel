"use client";

import { cn } from "@/lib/cn";
import { apiDelete, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Icon } from "@/ui/icon";
import { Input, Select, Switch } from "@/ui/inputs";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import {
  ArrowDownUp,
  ChevronDown,
  Copy,
  Filter,
  Layers,
  Link2,
  ListFilter,
  Maximize2,
  MoreHorizontal,
  Plus,
  Search,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import { propertyType } from "../properties/registry";
import { filterOperatorLabels, unaryOperators } from "../properties/registry.types";
import type { DatabaseStore } from "../store";
import { FilterEditor } from "./filter-editor";
import { GroupEditor } from "./group-editor";
import { layoutIcons, layoutLabels } from "./layout-meta";
import { PropertiesMenu } from "./properties-menu";
import { SortEditor } from "./sort-editor";

export function DatabaseToolbar({
  store,
  inline,
  linked,
  onCreateView,
  onOpenFullPage,
}: {
  store: DatabaseStore;
  inline?: boolean;
  linked?: boolean;
  onCreateView: (layout: string) => void;
  onOpenFullPage?: () => void;
}) {
  const { database, view, setViewId, updateView, createRow, refresh } = store;
  const { toast } = useToast();
  const [searchOpen, setSearchOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);

  if (!database || !view) return null;

  const filterCount = countFilters(view.filter);
  const sortCount = view.sorts.length;

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1 border-b border-[var(--border)]">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto easel-scroll">
          {database.views.map((v) => (
            <div key={v.id} className="group/tab relative flex items-center">
              {renaming === v.id ? (
                <input
                  autoFocus
                  defaultValue={v.name}
                  className="h-7 w-24 rounded-[4px] bg-[var(--bg-hover)] px-1.5 text-[14px] outline-none"
                  onBlur={(e) => {
                    setRenaming(null);
                    if (e.target.value.trim())
                      updateView({ id: v.id, name: e.target.value.trim() } as any);
                  }}
                  onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                />
              ) : (
                <button
                  type="button"
                  className={cn(
                    "flex h-8 items-center gap-1.5 px-2 text-[14px] font-medium transition-colors",
                    v.id === view.id
                      ? "text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                  )}
                  onClick={() => (v.id === view.id ? setRenaming(v.id) : setViewId(v.id))}
                >
                  <Icon name={layoutIcons[v.layout]} size={15} />
                  {v.name}
                  {v.id === view.id ? (
                    <span className="absolute inset-x-0 -bottom-px h-0.5 bg-[var(--text-primary)]" />
                  ) : null}
                </button>
              )}
            </div>
          ))}
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                className="flex h-7 w-7 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
                aria-label="Add a view"
              >
                <Plus size={16} />
              </button>
            </MenuTrigger>
            <MenuContent>
              <MenuLabel>New view</MenuLabel>
              {Object.entries(layoutLabels).map(([layout, label]) => (
                <MenuItem
                  key={layout}
                  icon={<Icon name={layoutIcons[layout as keyof typeof layoutIcons]} size={15} />}
                  onSelect={() => onCreateView(layout)}
                >
                  {label}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        </div>

        <div className="flex shrink-0 items-center gap-0.5 pb-1">
          <Popover>
            <PopoverTrigger asChild>
              <Button
                size="sm"
                variant="subtle"
                className={filterCount ? "text-[var(--accent)]" : ""}
              >
                <Filter size={15} />
                {filterCount ? `Filter ${filterCount}` : ""}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[420px] p-0">
              <FilterEditor store={store} />
            </PopoverContent>
          </Popover>

          <Popover>
            <PopoverTrigger asChild>
              <Button
                size="sm"
                variant="subtle"
                className={sortCount ? "text-[var(--accent)]" : ""}
              >
                <ArrowDownUp size={15} />
                {sortCount ? `Sort ${sortCount}` : ""}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[360px] p-0">
              <SortEditor store={store} />
            </PopoverContent>
          </Popover>

          {searchOpen ? (
            <span className="flex items-center gap-1">
              <Input
                autoFocus
                placeholder="Search in database…"
                className="h-7 w-40"
                onChange={(e) => store.setLocalState((s) => ({ ...s, search: e.target.value }))}
                onBlur={(e) => !e.target.value && setSearchOpen(false)}
              />
              <button
                type="button"
                onClick={() => {
                  store.setLocalState((s) => ({ ...s, search: "" }));
                  setSearchOpen(false);
                }}
                aria-label="Close search"
              >
                <X size={14} className="text-[var(--text-tertiary)]" />
              </button>
            </span>
          ) : (
            <Button
              size="icon"
              variant="subtle"
              onClick={() => setSearchOpen(true)}
              aria-label="Search"
            >
              <Search size={15} />
            </Button>
          )}

          {inline && onOpenFullPage ? (
            <Button
              size="icon"
              variant="subtle"
              onClick={onOpenFullPage}
              aria-label="Open as full page"
            >
              <Maximize2 size={15} />
            </Button>
          ) : null}

          <Menu>
            <MenuTrigger asChild>
              <Button size="icon" variant="subtle" aria-label="View options">
                <MoreHorizontal size={16} />
              </Button>
            </MenuTrigger>
            <MenuContent align="end" className="w-[260px]">
              <MenuLabel>Layout</MenuLabel>
              {Object.entries(layoutLabels).map(([layout, label]) => (
                <MenuItem
                  key={layout}
                  icon={<Icon name={layoutIcons[layout as keyof typeof layoutIcons]} size={15} />}
                  onSelect={() => updateView({ layout: layout as any })}
                >
                  {label}
                  {view.layout === layout ? " ✓" : ""}
                </MenuItem>
              ))}
              <MenuSeparator />
              <MenuSub>
                <MenuSubTrigger icon={<Settings2 size={15} />}>Properties</MenuSubTrigger>
                <MenuSubContent>
                  <PropertiesMenu store={store} />
                </MenuSubContent>
              </MenuSub>
              <MenuSub>
                <MenuSubTrigger icon={<Layers size={15} />}>Group</MenuSubTrigger>
                <MenuSubContent>
                  <GroupEditor store={store} field="group" />
                </MenuSubContent>
              </MenuSub>
              <MenuSub>
                <MenuSubTrigger icon={<Layers size={15} />}>Sub-group</MenuSubTrigger>
                <MenuSubContent>
                  <GroupEditor store={store} field="subGroup" />
                </MenuSubContent>
              </MenuSub>
              <MenuSub>
                <MenuSubTrigger icon={<ListFilter size={15} />}>Load limit</MenuSubTrigger>
                <MenuSubContent>
                  {[10, 25, 50, 100, 10000].map((limit) => (
                    <MenuItem
                      key={limit}
                      onSelect={() => updateView({ options: { loadLimit: limit } })}
                    >
                      {limit === 10000 ? "All" : limit}
                      {view.options.loadLimit === limit ? " ✓" : ""}
                    </MenuItem>
                  ))}
                </MenuSubContent>
              </MenuSub>
              <MenuSeparator />
              <MenuCheckboxItem
                checked={view.locked}
                onCheckedChange={(v) => updateView({ locked: v })}
              >
                Lock views
              </MenuCheckboxItem>
              <MenuItem
                icon={<Link2 size={15} />}
                onSelect={() => {
                  navigator.clipboard.writeText(
                    `${location.origin}/${database.pageId}/v/${view.id}`,
                  );
                  toast("Link to view copied");
                }}
              >
                Copy link to view
              </MenuItem>
              <MenuItem
                icon={<Copy size={15} />}
                onSelect={async () => {
                  await apiPost(`/api/views/${view.id}/duplicate`);
                  refresh();
                }}
              >
                Duplicate view
              </MenuItem>
              <MenuItem
                icon={<Trash2 size={15} />}
                destructive
                onSelect={async () => {
                  await apiDelete(`/api/views/${view.id}`);
                  setViewId(undefined);
                  refresh();
                }}
              >
                Delete view
              </MenuItem>
            </MenuContent>
          </Menu>

          <NewRowButton store={store} />
        </div>
      </div>

      {filterCount ? <FilterChips store={store} /> : null}
    </div>
  );
}

function NewRowButton({ store }: { store: DatabaseStore }) {
  const [templates, setTemplates] = useState<{ id: string; title: string }[] | null>(null);
  return (
    <span className="flex items-stretch overflow-hidden rounded-[4px]">
      <Button
        size="sm"
        variant="primary"
        className="rounded-r-none"
        onClick={() => store.createRow()}
      >
        New
      </Button>
      <Menu
        onOpenChange={(open) => {
          if (open && !templates)
            fetch(`/api/databases/${store.database?.pageId}/templates`)
              .then((r) => r.json() as Promise<{ templates: { id: string; title: string }[] }>)
              .then((r) => setTemplates(r.templates ?? []))
              .catch(() => setTemplates([]));
        }}
      >
        <MenuTrigger asChild>
          <button
            type="button"
            className="flex w-6 items-center justify-center bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]"
            aria-label="New from template"
          >
            <ChevronDown size={14} />
          </button>
        </MenuTrigger>
        <MenuContent align="end">
          <MenuLabel>Templates</MenuLabel>
          {templates?.length ? (
            templates.map((t) => (
              <MenuItem key={t.id} onSelect={() => store.createRow({}, undefined, t.id)}>
                {t.title || "Untitled"}
              </MenuItem>
            ))
          ) : (
            <MenuItem disabled>No templates yet</MenuItem>
          )}
          <MenuSeparator />
          <MenuItem
            icon={<Plus size={15} />}
            onSelect={async () => {
              await apiPost(`/api/databases/${store.database?.pageId}/templates`, {});
              store.refresh();
            }}
          >
            New template
          </MenuItem>
        </MenuContent>
      </Menu>
    </span>
  );
}

function FilterChips({ store }: { store: DatabaseStore }) {
  const { database, view, updateView } = store;
  if (!database || !view?.filter?.conditions?.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1 py-1">
      {view.filter.conditions.map((condition, index) => {
        if ("conditions" in condition)
          return (
            <Chip key={index} color="blue">
              Group of {condition.conditions.length}
            </Chip>
          );
        const property = database.properties.find((p) => p.id === condition.property);
        if (!property) return null;
        const core = propertyType(property.type);
        const operatorLabel =
          (filterOperatorLabels as Record<string, string>)[condition.operator] ??
          condition.operator;
        const valueLabel = (unaryOperators as string[]).includes(condition.operator)
          ? ""
          : formatOperand(property, condition.value);
        return (
          <Chip
            key={index}
            color="default"
            onRemove={() =>
              updateView({
                filter: {
                  ...view.filter!,
                  conditions: view.filter!.conditions.filter((_, i) => i !== index),
                },
              })
            }
          >
            {property.name} {operatorLabel.toLowerCase()} {valueLabel}
          </Chip>
        );
      })}
    </div>
  );
}

function formatOperand(property: any, value: unknown): string {
  if (value === null || value === undefined) return "";
  if (["select", "status", "multi_select"].includes(property.type))
    return property.options?.find((o: any) => o.id === value)?.name ?? String(value);
  if (typeof value === "object" && value && "kind" in value)
    return String((value as any).kind).replace(/_/g, " ");
  return String(value);
}

export function countFilters(filter: any): number {
  if (!filter?.conditions) return 0;
  return filter.conditions.reduce(
    (n: number, c: any) => n + ("conditions" in c ? countFilters(c) : 1),
    0,
  );
}
