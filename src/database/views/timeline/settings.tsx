"use client";

import { iconButtonClass } from "@/ui/button";
import { Icon } from "@/ui/icon";
import { SlidersHorizontal } from "@/ui/icons";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@/ui/menu";
import { Tooltip } from "@/ui/tooltip";
import type { DatabaseDTO, PropertyDTO, ViewDTO, ViewOptions } from "../../types";
import { propertyIcons } from "../../ui/layout-meta";
import { ZOOMS, ZOOM_ORDER, type ZoomKey } from "./zoom";

const NONE = "__none";

export function TimelineSettings({
  database,
  view,
  dateProperty,
  endProperty,
  colorProperty,
  dependencyProperty,
  zoom,
  showTable,
  showWeekends,
  tableProps,
  onZoom,
  update,
}: {
  database: DatabaseDTO;
  view: ViewDTO;
  dateProperty: PropertyDTO;
  endProperty: PropertyDTO | null;
  colorProperty: PropertyDTO | null;
  dependencyProperty: PropertyDTO | null;
  zoom: ZoomKey;
  showTable: boolean;
  showWeekends: boolean;
  tableProps: PropertyDTO[];
  onZoom: (zoom: ZoomKey) => void;
  update: (options: ViewOptions) => void;
}) {
  const dateProps = database.properties.filter((p) => p.type === "date");
  const colorProps = database.properties.filter((p) => p.type === "select" || p.type === "status");
  const relationProps = database.properties.filter(
    (p) => p.type === "relation" && p.config?.targetDatabaseId === database.pageId,
  );
  const columnProps = database.properties.filter((p) => p.type !== "title");
  const selected = new Set(tableProps.map((p) => p.id));
  const icon = (p: PropertyDTO) => (
    <Icon
      name={propertyIcons[p.type] ?? "Type"}
      size={15}
      className="text-[var(--text-tertiary)]"
    />
  );

  return (
    <Menu>
      <Tooltip label="Timeline settings">
        <MenuTrigger asChild>
          <button
            type="button"
            className={`${iconButtonClass} data-[state=open]:bg-[var(--bg-hover)] data-[state=open]:text-[var(--text-secondary)]`}
            aria-label="Timeline settings"
          >
            <SlidersHorizontal size={16} />
          </button>
        </MenuTrigger>
      </Tooltip>
      <MenuContent align="end" className="w-[260px]">
        <MenuLabel>Timeline</MenuLabel>
        <MenuSub>
          <MenuSubTrigger>
            <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
              <span>Start date</span>
              <span className="truncate text-[12px] text-[var(--text-tertiary)]">
                {dateProperty.name}
              </span>
            </span>
          </MenuSubTrigger>
          <MenuSubContent className="w-[220px]">
            <MenuRadioGroup
              value={dateProperty.id}
              onValueChange={(id) =>
                update({
                  dateProperty: id,
                  ...(endProperty?.id === id ? { endDateProperty: null } : {}),
                })
              }
            >
              {dateProps.map((p) => (
                <MenuRadioItem key={p.id} value={p.id}>
                  {p.name}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuSubContent>
        </MenuSub>
        <MenuSub>
          <MenuSubTrigger>
            <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
              <span>End date</span>
              <span className="truncate text-[12px] text-[var(--text-tertiary)]">
                {endProperty?.name ?? "Date range"}
              </span>
            </span>
          </MenuSubTrigger>
          <MenuSubContent className="w-[240px]">
            <MenuRadioGroup
              value={endProperty?.id ?? NONE}
              onValueChange={(id) => update({ endDateProperty: id === NONE ? null : id })}
            >
              <MenuRadioItem value={NONE}>Use the end of {dateProperty.name}</MenuRadioItem>
              {dateProps
                .filter((p) => p.id !== dateProperty.id)
                .map((p) => (
                  <MenuRadioItem key={p.id} value={p.id}>
                    {p.name}
                  </MenuRadioItem>
                ))}
            </MenuRadioGroup>
          </MenuSubContent>
        </MenuSub>
        <MenuSub>
          <MenuSubTrigger>
            <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
              <span>Zoom</span>
              <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
                {ZOOMS[zoom].label}
              </span>
            </span>
          </MenuSubTrigger>
          <MenuSubContent className="w-[180px]">
            <MenuRadioGroup value={zoom} onValueChange={(z) => onZoom(z as ZoomKey)}>
              {ZOOM_ORDER.map((key) => (
                <MenuRadioItem key={key} value={key}>
                  {ZOOMS[key].label}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuSubContent>
        </MenuSub>
        <MenuSub>
          <MenuSubTrigger>
            <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
              <span>Colour by</span>
              <span className="truncate text-[12px] text-[var(--text-tertiary)]">
                {colorProperty?.name ?? "Default"}
              </span>
            </span>
          </MenuSubTrigger>
          <MenuSubContent className="w-[220px]">
            <MenuRadioGroup
              value={colorProperty?.id ?? NONE}
              onValueChange={(id) => update({ colorPropertyId: id === NONE ? null : id })}
            >
              <MenuRadioItem value={NONE}>Default</MenuRadioItem>
              {colorProps.map((p) => (
                <MenuRadioItem key={p.id} value={p.id}>
                  {p.name}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuSubContent>
        </MenuSub>
        <MenuSub>
          <MenuSubTrigger>
            <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
              <span>Dependencies</span>
              <span className="truncate text-[12px] text-[var(--text-tertiary)]">
                {dependencyProperty?.name ?? "Off"}
              </span>
            </span>
          </MenuSubTrigger>
          <MenuSubContent className="w-[260px]">
            {relationProps.length ? (
              <MenuRadioGroup
                value={dependencyProperty?.id ?? NONE}
                onValueChange={(id) =>
                  update({ dependencies: id === NONE ? null : { relationPropertyId: id } })
                }
              >
                <MenuRadioItem value={NONE}>Off</MenuRadioItem>
                {relationProps.map((p) => (
                  <MenuRadioItem key={p.id} value={p.id}>
                    {p.name} (blocked by)
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            ) : (
              <MenuItem
                disabled
                description="Add a relation from this database to itself, then pick it here."
              >
                No relation to this database
              </MenuItem>
            )}
          </MenuSubContent>
        </MenuSub>
        <MenuSeparator />
        <MenuCheckboxItem checked={showTable} onCheckedChange={(v) => update({ showTable: v })}>
          Show table
        </MenuCheckboxItem>
        <MenuCheckboxItem
          checked={showWeekends}
          onCheckedChange={(v) => update({ showWeekends: v })}
        >
          Show weekends
        </MenuCheckboxItem>
        {showTable ? (
          <MenuSub>
            <MenuSubTrigger>Table properties</MenuSubTrigger>
            <MenuSubContent className="w-[240px]">
              {columnProps.length ? null : <MenuItem disabled>No other properties yet</MenuItem>}
              {columnProps.map((p) => (
                <MenuCheckboxItem
                  key={p.id}
                  icon={icon(p)}
                  checked={selected.has(p.id)}
                  onCheckedChange={(v) =>
                    update({
                      tablePropertyIds: v
                        ? [...(view.options.tablePropertyIds ?? []), p.id]
                        : (view.options.tablePropertyIds ?? []).filter((id) => id !== p.id),
                    })
                  }
                >
                  {p.name}
                </MenuCheckboxItem>
              ))}
            </MenuSubContent>
          </MenuSub>
        ) : null}
      </MenuContent>
    </Menu>
  );
}
