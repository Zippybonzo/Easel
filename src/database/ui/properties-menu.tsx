"use client";

import { apiPost } from "@/lib/fetcher";
import { Icon } from "@/ui/icon";
import { MenuItem, MenuLabel, MenuSeparator } from "@/ui/menu";
import { Eye, EyeOff, Plus } from "lucide-react";
import type { DatabaseStore } from "../store";
import { propertyIcons } from "./layout-meta";

export function PropertiesMenu({ store }: { store: DatabaseStore }) {
  const { database, view, updateView, refresh } = store;
  if (!database || !view) return null;
  const visible = view.visibleProperties ?? database.properties.map((p) => p.id);

  const toggle = (id: string) =>
    updateView({
      visibleProperties: visible.includes(id) ? visible.filter((v) => v !== id) : [...visible, id],
    });

  const shown = database.properties.filter((p) => visible.includes(p.id));
  const hidden = database.properties.filter((p) => !visible.includes(p.id));

  return (
    <>
      <MenuLabel>Shown in {view.name}</MenuLabel>
      {shown.map((p) => (
        <MenuItem
          key={p.id}
          icon={<Icon name={propertyIcons[p.type] ?? "Square"} size={15} />}
          onSelect={(e) => {
            e.preventDefault();
            if (p.type !== "title") toggle(p.id);
          }}
        >
          <span className="flex items-center justify-between">
            {p.name}
            {p.type !== "title" ? <Eye size={14} className="text-[var(--text-tertiary)]" /> : null}
          </span>
        </MenuItem>
      ))}
      {hidden.length ? (
        <>
          <MenuSeparator />
          <MenuLabel>Hidden</MenuLabel>
          {hidden.map((p) => (
            <MenuItem
              key={p.id}
              icon={<Icon name={propertyIcons[p.type] ?? "Square"} size={15} />}
              onSelect={(e) => {
                e.preventDefault();
                toggle(p.id);
              }}
            >
              <span className="flex items-center justify-between">
                {p.name}
                <EyeOff size={14} className="text-[var(--text-tertiary)]" />
              </span>
            </MenuItem>
          ))}
        </>
      ) : null}
      <MenuSeparator />
      <MenuItem
        icon={<Plus size={15} />}
        onSelect={async () => {
          await apiPost(`/api/databases/${database.pageId}/properties`, {
            name: "Property",
            type: "text",
          });
          refresh();
        }}
      >
        New property
      </MenuItem>
    </>
  );
}
