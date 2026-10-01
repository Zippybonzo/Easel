"use client";

import { Icon } from "@/ui/icon";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverAnchor, PopoverContent } from "@/ui/popover";
import { ChevronRight, Copy, MoreHorizontal, SquareMousePointer, Trash2, X } from "lucide-react";
import { useState } from "react";
import { propertyType } from "../../properties/registry";
import type { PropertyDTO, RowDTO } from "../../types";
import { PropertyCell } from "../../ui/cells";
import { propertyIcons } from "../../ui/layout-meta";
import { isClearable } from "./paste";

const barButton =
  "easel-hover flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]";

export function RowActionBar({
  count,
  properties,
  sample,
  readOnly,
  onDelete,
  onDuplicate,
  onApply,
  onCopy,
  onSelectAll,
  onClear,
}: {
  count: number;
  properties: PropertyDTO[];
  sample: RowDTO | null;
  readOnly: boolean;
  onDelete: () => void;
  onDuplicate: () => void;
  onApply: (property: PropertyDTO, value: unknown) => void;
  onCopy: () => void;
  onSelectAll: () => void;
  onClear: () => void;
}) {
  const [editing, setEditing] = useState<PropertyDTO | null>(null);
  const [draft, setDraft] = useState<unknown>(null);
  const editable = properties.filter((p) => isClearable(p) && p.type !== "title");

  return (
    <Popover open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
      <PopoverAnchor asChild>
        <div
          className="easel-fade-up fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-0.5 rounded-[12px] bg-[var(--bg-primary)] p-1 text-[13px]"
          style={{ boxShadow: "var(--shadow-popover)" }}
          role="toolbar"
          aria-label="Selected rows"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <span className="px-2 font-medium text-[var(--accent)]">{count} selected</span>
          {!readOnly ? (
            <>
              <span className="mx-0.5 h-4 w-px bg-[var(--border-strong)]" />
              <Menu>
                <MenuTrigger asChild>
                  <button type="button" className={barButton}>
                    Edit property <ChevronRight size={13} />
                  </button>
                </MenuTrigger>
                <MenuContent side="top" className="w-[240px]">
                  <MenuLabel>Set a property on {count} rows</MenuLabel>
                  {editable.map((p) => (
                    <MenuItem
                      key={p.id}
                      icon={<Icon name={propertyIcons[p.type] ?? "Square"} size={15} />}
                      onSelect={() => {
                        setDraft(propertyType(p.type).empty());
                        setTimeout(() => setEditing(p), 0);
                      }}
                    >
                      {p.name}
                    </MenuItem>
                  ))}
                </MenuContent>
              </Menu>
              <button type="button" className={barButton} onClick={onDuplicate}>
                <Copy size={14} /> Duplicate
              </button>
              <button
                type="button"
                className={`${barButton} hover:text-[var(--danger)]`}
                onClick={onDelete}
              >
                <Trash2 size={14} /> Delete
              </button>
            </>
          ) : null}
          <Menu>
            <MenuTrigger asChild>
              <button type="button" className={barButton} aria-label="More actions">
                <MoreHorizontal size={15} />
              </button>
            </MenuTrigger>
            <MenuContent side="top" align="end">
              <MenuItem icon={<Copy size={15} />} onSelect={onCopy}>
                Copy as table
              </MenuItem>
              <MenuItem icon={<SquareMousePointer size={15} />} onSelect={onSelectAll}>
                Select all loaded rows
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={<X size={15} />} onSelect={onClear}>
                Clear selection
              </MenuItem>
            </MenuContent>
          </Menu>
          <button
            type="button"
            className="easel-hover flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            onClick={onClear}
            aria-label="Clear selection"
          >
            <X size={14} />
          </button>
        </div>
      </PopoverAnchor>
      <PopoverContent side="top" align="center" sideOffset={8} className="w-[300px] p-3">
        {editing && sample ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
              <Icon name={propertyIcons[editing.type] ?? "Square"} size={13} />
              {editing.name}
              <span className="ml-auto font-normal text-[var(--text-tertiary)]">{count} rows</span>
            </div>
            <div className="min-h-[30px] rounded-[8px] bg-[var(--bg-input)] px-2 py-1">
              <PropertyCell
                property={editing}
                row={{ ...sample, values: { ...sample.values, [editing.id]: draft } }}
                value={draft}
                variant="field"
                onChange={(value) => {
                  setDraft(value);
                  onApply(editing, value);
                }}
              />
            </div>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
