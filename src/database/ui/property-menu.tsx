"use client";

import { apiDelete, apiPatch, apiPost } from "@/lib/fetcher";
import type { MenuInput } from "@/lib/menu-entries";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/ui/context-menu";
import { Icon } from "@/ui/icon";
import { ArrowLeftRight, Copy, EyeOff, Pencil, Trash2, Wand2 } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import {
  Menu,
  MenuContent,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@/ui/menu";
import { ContextMenuEntries, MenuEntries } from "@/ui/menu-entries";
import { useToast } from "@/ui/toast";
import { useRef, useState } from "react";
import { convertibleTypes, isDestructive } from "../convert";
import { propertyRegistry } from "../properties/registry";
import type { DatabaseStore } from "../store";
import type { PropertyDTO } from "../types";
import { dataOpsEntries } from "./data-ops/entries";
import { propertyIcons } from "./layout-meta";
import { PropertyConfigEditor } from "./property-config";

const DUPLICABLE_WITH_VALUES = new Set([
  "text",
  "number",
  "select",
  "multi_select",
  "status",
  "date",
  "person",
  "checkbox",
  "url",
  "email",
  "phone",
  "relation",
  "place",
]);

/**
 * The property actions that do not need a form, as menu entries. The column
 * header's dropdown and its right-click menu are both built from these.
 */
export function usePropertyEntries(property: PropertyDTO, store: DatabaseStore) {
  const { refresh, view, updateView, database } = store;
  const { toast } = useToast();
  const title = property.type === "title";
  const visibleIds = () => view?.visibleProperties ?? database?.properties.map((p) => p.id) ?? [];

  const type: MenuInput = {
    type: "sub",
    label: `Type: ${propertyRegistry[property.type].label}`,
    icon: <Icon name={propertyIcons[property.type] ?? "Square"} size={15} />,
    entries: convertibleTypes(property.type).map(
      (next): MenuInput => ({
        type: "item",
        label: propertyRegistry[next].label,
        icon: <Icon name={propertyIcons[next] ?? "Square"} size={15} />,
        onSelect: async () => {
          if (
            isDestructive(property.type, next) &&
            !confirm("This conversion may lose data. Continue?")
          )
            return;
          await apiPost(`/api/properties/${property.id}/convert`, { type: next });
          refresh();
          toast(`Changed to ${propertyRegistry[next].label}`);
        },
      }),
    ),
  };

  const manage: MenuInput[] = [
    {
      type: "item",
      label: "Hide in view",
      icon: <EyeOff size={15} />,
      disabled: title,
      onSelect: () =>
        updateView({ visibleProperties: visibleIds().filter((v) => v !== property.id) }),
    },
    {
      type: "item",
      label: "Duplicate property",
      icon: <Copy size={15} />,
      disabled: title,
      onSelect: async () => {
        await apiPost(`/api/properties/${property.id}/duplicate`, { withValues: false });
        refresh();
      },
    },
    DUPLICABLE_WITH_VALUES.has(property.type) && {
      type: "item",
      label: "Duplicate with values",
      icon: <Copy size={15} />,
      onSelect: async () => {
        await apiPost(`/api/properties/${property.id}/duplicate`, { withValues: true });
        refresh();
      },
    },
    ...dataOpsEntries(property),
    {
      type: "item",
      label: "Move left",
      icon: <ArrowLeftRight size={15} />,
      onSelect: () => {
        const visible = visibleIds();
        const index = visible.indexOf(property.id);
        if (index <= 0) return;
        const next = [...visible];
        next.splice(index - 1, 0, ...next.splice(index, 1));
        updateView({ visibleProperties: next });
      },
    },
  ];

  const remove: MenuInput = {
    type: "item",
    label: "Delete property",
    icon: <Trash2 size={15} />,
    danger: true,
    disabled: title,
    onSelect: async () => {
      await apiDelete(`/api/properties/${property.id}`);
      refresh();
      toast("Property deleted — it can be restored for 30 days", {
        action: {
          label: "Undo",
          onClick: async () => {
            await apiPost(`/api/properties/${property.id}/restore`);
            refresh();
          },
        },
      });
    },
  };

  return { type, manage, remove };
}

export function PropertyMenu({
  property,
  store,
  children,
  extra,
  open,
  onOpenChange,
  contextMenu,
}: {
  property: PropertyDTO;
  store: DatabaseStore;
  children: React.ReactNode;
  extra?: React.ReactNode;
  /** Controlled open state, so a right-click menu can open this one. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Also give the trigger a right-click menu with the same actions. */
  contextMenu?: boolean;
}) {
  const { refresh } = store;
  const [name, setName] = useState(property.name);
  const [innerOpen, setInnerOpen] = useState(false);
  const editRequested = useRef(false);
  const entries = usePropertyEntries(property, store);
  const isOpen = open ?? innerOpen;
  const changeOpen = (next: boolean) => {
    setInnerOpen(next);
    onOpenChange?.(next);
  };

  const rename = async () => {
    if (name.trim() && name !== property.name) {
      await apiPatch(`/api/properties/${property.id}`, { name: name.trim() });
      refresh();
    }
  };

  return (
    <Menu open={isOpen} onOpenChange={changeOpen}>
      {contextMenu ? (
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <MenuTrigger asChild>{children}</MenuTrigger>
          </ContextMenuTrigger>
          <ContextMenuContent
            onCloseAutoFocus={(event) => {
              if (!editRequested.current) return;
              editRequested.current = false;
              event.preventDefault();
            }}
          >
            <ContextMenuEntries
              entries={[
                {
                  type: "item",
                  label: "Edit property",
                  icon: <Pencil size={15} />,
                  onSelect: () => {
                    editRequested.current = true;
                    changeOpen(true);
                  },
                },
                { type: "separator" },
                entries.type,
                ...entries.manage,
                { type: "separator" },
                entries.remove,
              ]}
            />
          </ContextMenuContent>
        </ContextMenu>
      ) : (
        <MenuTrigger asChild>{children}</MenuTrigger>
      )}
      <MenuContent className="w-[260px]">
        <div className="px-1 pb-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={rename}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        </div>
        <MenuEntries entries={[entries.type]} />
        <MenuSub>
          <MenuSubTrigger icon={<Wand2 size={15} />}>Configure</MenuSubTrigger>
          <MenuSubContent>
            <PropertyConfigEditor property={property} store={store} />
          </MenuSubContent>
        </MenuSub>
        {extra}
        <MenuSeparator />
        <MenuEntries entries={entries.manage} />
        <MenuSeparator />
        <MenuEntries entries={[entries.remove]} />
      </MenuContent>
    </Menu>
  );
}
