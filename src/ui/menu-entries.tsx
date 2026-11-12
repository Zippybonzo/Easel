"use client";

import { type MenuEntry, type MenuInput, tidyEntries } from "@/lib/menu-entries";
import type { ReactElement } from "react";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  type ContextMenuTriggerProps,
} from "./context-menu";
import {
  MenuCheckboxItem,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
} from "./menu";

/**
 * One description of a menu, drawn as a right-click menu or as a "…" dropdown.
 * Keeping a surface's right-click and button menus on the same entries is what
 * stops them drifting apart.
 */
export function ContextMenuEntries({ entries }: { entries: readonly MenuInput[] }) {
  return <>{tidyEntries(entries).map((entry, i) => renderContext(entry, i))}</>;
}

/** A right-click menu for `children` made of fixed entries. */
export function EntriesContextMenu({
  entries,
  children,
  native,
  onOpenChange,
}: {
  entries: readonly MenuInput[];
  children: ReactElement;
  native?: ContextMenuTriggerProps["native"];
  onOpenChange?: (open: boolean) => void;
}) {
  if (!tidyEntries(entries).length) return children;
  return (
    <ContextMenu onOpenChange={onOpenChange}>
      <ContextMenuTrigger asChild native={native}>
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuEntries entries={entries} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function MenuEntries({ entries }: { entries: readonly MenuInput[] }) {
  return <>{tidyEntries(entries).map((entry, i) => renderDropdown(entry, i))}</>;
}

function renderContext(entry: MenuEntry, key: number) {
  switch (entry.type) {
    case "item":
      return (
        <ContextMenuItem
          key={key}
          icon={entry.icon}
          shortcut={entry.shortcut}
          destructive={entry.danger}
          disabled={entry.disabled}
          onSelect={entry.onSelect}
        >
          {entry.label}
        </ContextMenuItem>
      );
    case "check":
      return (
        <ContextMenuCheckboxItem
          key={key}
          icon={entry.icon}
          shortcut={entry.shortcut}
          checked={entry.checked}
          disabled={entry.disabled}
          onCheckedChange={entry.onChange}
        >
          {entry.label}
        </ContextMenuCheckboxItem>
      );
    case "radios":
      return (
        <ContextMenuRadioGroup key={key} value={entry.value} onValueChange={entry.onChange}>
          {entry.options.map((option) => (
            <ContextMenuRadioItem
              key={option.value}
              value={option.value}
              icon={option.icon}
              disabled={option.disabled}
            >
              {option.label}
            </ContextMenuRadioItem>
          ))}
        </ContextMenuRadioGroup>
      );
    case "sub":
      return (
        <ContextMenuSub key={key}>
          <ContextMenuSubTrigger icon={entry.icon} disabled={entry.disabled}>
            {entry.label}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent>
            <ContextMenuEntries entries={entry.entries} />
          </ContextMenuSubContent>
        </ContextMenuSub>
      );
    case "label":
      return <ContextMenuLabel key={key}>{entry.label}</ContextMenuLabel>;
    case "separator":
      return <ContextMenuSeparator key={key} />;
    case "custom":
      return <span key={key}>{entry.node}</span>;
  }
}

function renderDropdown(entry: MenuEntry, key: number) {
  switch (entry.type) {
    case "item":
      return (
        <MenuItem
          key={key}
          icon={entry.icon}
          shortcut={entry.shortcut}
          destructive={entry.danger}
          disabled={entry.disabled}
          onSelect={entry.onSelect}
        >
          {entry.label}
        </MenuItem>
      );
    case "check":
      return (
        <MenuCheckboxItem
          key={key}
          icon={entry.icon}
          shortcut={entry.shortcut}
          checked={entry.checked}
          disabled={entry.disabled}
          onCheckedChange={entry.onChange}
        >
          {entry.label}
        </MenuCheckboxItem>
      );
    case "radios":
      return (
        <MenuRadioGroup key={key} value={entry.value} onValueChange={entry.onChange}>
          {entry.options.map((option) => (
            <MenuRadioItem
              key={option.value}
              value={option.value}
              icon={option.icon}
              disabled={option.disabled}
            >
              {option.label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      );
    case "sub":
      return (
        <MenuSub key={key}>
          <MenuSubTrigger icon={entry.icon} disabled={entry.disabled}>
            {entry.label}
          </MenuSubTrigger>
          <MenuSubContent>
            <MenuEntries entries={entry.entries} />
          </MenuSubContent>
        </MenuSub>
      );
    case "label":
      return <MenuLabel key={key}>{entry.label}</MenuLabel>;
    case "separator":
      return <MenuSeparator key={key} />;
    case "custom":
      return <span key={key}>{entry.node}</span>;
  }
}
