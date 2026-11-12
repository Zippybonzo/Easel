"use client";

import { apiPost } from "@/lib/fetcher";
import { Icon } from "@/ui/icon";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { propertyTypeGroups } from "../properties/registry";
import type { DatabaseStore } from "../store";
import { propertyIcons } from "./layout-meta";

const groupLabels = { basic: "Basic", advanced: "Advanced", computed: "Automatic" } as const;

export function NewPropertyMenu({
  store,
  children,
}: {
  store: DatabaseStore;
  children: React.ReactNode;
}) {
  const { database, refresh } = store;
  const { toast } = useToast();
  const create = async (type: string, label: string) => {
    if (!database) return;
    try {
      await apiPost(`/api/databases/${database.pageId}/properties`, { name: label, type });
      refresh();
    } catch (e) {
      toast((e as Error).message || "Could not add the property", { tone: "error" });
    }
  };

  return (
    <Menu>
      <MenuTrigger asChild>{children}</MenuTrigger>
      <MenuContent align="end" className="w-[240px]">
        {(["basic", "advanced", "computed"] as const).map((group) => (
          <div key={group}>
            <MenuLabel>{groupLabels[group]}</MenuLabel>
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
