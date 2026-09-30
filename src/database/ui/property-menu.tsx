"use client";

import { apiDelete, apiPatch, apiPost } from "@/lib/fetcher";
import { Icon } from "@/ui/icon";
import { Input, Select, Switch } from "@/ui/inputs";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { ArrowLeftRight, Copy, EyeOff, Pencil, Trash2, Wand2 } from "lucide-react";
import { useState } from "react";
import { convertibleTypes, isDestructive } from "../convert";
import { propertyRegistry } from "../properties/registry";
import type { DatabaseStore } from "../store";
import type { PropertyDTO } from "../types";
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

export function PropertyMenu({
  property,
  store,
  children,
  extra,
}: {
  property: PropertyDTO;
  store: DatabaseStore;
  children: React.ReactNode;
  extra?: React.ReactNode;
}) {
  const { refresh, view, updateView, database } = store;
  const { toast } = useToast();
  const [name, setName] = useState(property.name);

  const rename = async () => {
    if (name.trim() && name !== property.name) {
      await apiPatch(`/api/properties/${property.id}`, { name: name.trim() });
      refresh();
    }
  };

  return (
    <Menu>
      <MenuTrigger asChild>{children}</MenuTrigger>
      <MenuContent className="w-[260px]">
        <div className="px-1 pb-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={rename}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        </div>
        <MenuSub>
          <MenuSubTrigger icon={<Icon name={propertyIcons[property.type] ?? "Square"} size={15} />}>
            Type: {propertyRegistry[property.type].label}
          </MenuSubTrigger>
          <MenuSubContent>
            {convertibleTypes(property.type).map((type) => (
              <MenuItem
                key={type}
                icon={<Icon name={propertyIcons[type] ?? "Square"} size={15} />}
                onSelect={async () => {
                  if (
                    isDestructive(property.type, type) &&
                    !confirm("This conversion may lose data. Continue?")
                  )
                    return;
                  await apiPost(`/api/properties/${property.id}/convert`, { type });
                  refresh();
                  toast(`Changed to ${propertyRegistry[type].label}`);
                }}
              >
                {propertyRegistry[type].label}
              </MenuItem>
            ))}
          </MenuSubContent>
        </MenuSub>
        <MenuSub>
          <MenuSubTrigger icon={<Wand2 size={15} />}>Configure</MenuSubTrigger>
          <MenuSubContent>
            <PropertyConfigEditor property={property} store={store} />
          </MenuSubContent>
        </MenuSub>
        {extra}
        <MenuSeparator />
        <MenuItem
          icon={<EyeOff size={15} />}
          disabled={property.type === "title"}
          onSelect={() => {
            const visible = view?.visibleProperties ?? database?.properties.map((p) => p.id) ?? [];
            updateView({ visibleProperties: visible.filter((v) => v !== property.id) });
          }}
        >
          Hide in view
        </MenuItem>
        <MenuItem
          icon={<Copy size={15} />}
          disabled={property.type === "title"}
          onSelect={async () => {
            await apiPost(`/api/properties/${property.id}/duplicate`, { withValues: false });
            refresh();
          }}
        >
          Duplicate property
        </MenuItem>
        {DUPLICABLE_WITH_VALUES.has(property.type) ? (
          <MenuItem
            icon={<Copy size={15} />}
            onSelect={async () => {
              await apiPost(`/api/properties/${property.id}/duplicate`, { withValues: true });
              refresh();
            }}
          >
            Duplicate with values
          </MenuItem>
        ) : null}
        <MenuItem
          icon={<ArrowLeftRight size={15} />}
          onSelect={() => {
            const visible = view?.visibleProperties ?? database?.properties.map((p) => p.id) ?? [];
            const index = visible.indexOf(property.id);
            if (index <= 0) return;
            const next = [...visible];
            next.splice(index - 1, 0, ...next.splice(index, 1));
            updateView({ visibleProperties: next });
          }}
        >
          Move left
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          icon={<Trash2 size={15} />}
          destructive
          disabled={property.type === "title"}
          onSelect={async () => {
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
          }}
        >
          Delete property
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
