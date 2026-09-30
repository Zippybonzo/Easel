"use client";

import { Icon } from "@/ui/icon";
import { MenuItem, MenuLabel, MenuSeparator } from "@/ui/menu";
import { boardGroupableTypes, groupableTypes } from "../groups";
import type { DatabaseStore } from "../store";
import { propertyIcons } from "./layout-meta";

export function GroupEditor({
  store,
  field,
}: {
  store: DatabaseStore;
  field: "group" | "subGroup";
}) {
  const { database, view, updateView } = store;
  if (!database || !view) return null;
  const current = field === "group" ? view.group : view.subGroup;
  const allowed =
    view.layout === "board" && field === "group" ? boardGroupableTypes : groupableTypes();
  const candidates = database.properties.filter((p) => allowed.includes(p.type));

  return (
    <>
      <MenuLabel>Group by</MenuLabel>
      <MenuItem onSelect={() => updateView({ [field]: null } as any)}>
        None{!current ? " ✓" : ""}
      </MenuItem>
      {candidates.map((p) => (
        <MenuItem
          key={p.id}
          icon={<Icon name={propertyIcons[p.type] ?? "Square"} size={15} />}
          onSelect={() => updateView({ [field]: { propertyId: p.id } } as any)}
        >
          {p.name}
          {current?.propertyId === p.id ? " ✓" : ""}
        </MenuItem>
      ))}
      {current ? (
        <>
          <MenuSeparator />
          <MenuItem
            onSelect={() =>
              updateView({ [field]: { ...current, hideEmpty: !current.hideEmpty } } as any)
            }
          >
            Hide empty groups{current.hideEmpty ? " ✓" : ""}
          </MenuItem>
        </>
      ) : null}
    </>
  );
}
