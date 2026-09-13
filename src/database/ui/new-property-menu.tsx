"use client";

import { apiPost } from "@/lib/fetcher";
import { Icon } from "@/ui/icon";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/ui/menu";
import { propertyTypeGroups } from "../properties/registry";
import type { DatabaseStore } from "../store";
import { propertyIcons } from "./layout-meta";

export function NewPropertyMenu({
  store,
  children,
}: {
  store: DatabaseStore;
  children: React.ReactNode;
}) {
  const { database, refresh } = store;
  const create = async (type: string, label: string) => {
    if (!database) return;
    await apiPost(`/api/databases/${database.pageId}/properties`, { name: label, type });
    refresh();
  };

  return (
    <Menu>
      <MenuTrigger asChild>{children}</MenuTrigger>
      <MenuContent align="end" className="w-[240px]">
        {(["basic", "advanced", "computed"] as const).map((group) => (
          <div key={group}>
            <MenuLabel>{group === "computed" ? "Automatic" : group}</MenuLabel>
            {propertyTypeGroups[group]
              .filter((p) => p.id !== "title")
              .map((p) => (
                <MenuItem
                  key={p.id}
                  icon={<Icon name={propertyIcons[p.id] ?? "Square"} size={15} />}
                  onSelect={() => create(p.id, p.label)}
                >
                  {p.label}
                </MenuItem>
              ))}
          </div>
        ))}
      </MenuContent>
    </Menu>
  );
}
