"use client";

import type { MenuInput } from "@/lib/menu-entries";
import { Database, Search, SquarePen, Workflow } from "@/ui/icons";
import type { PropertyDTO } from "../../types";
import { TEXTUAL, openDataOps, writable } from "./api";

/** Property menu shortcuts into the data operations dialog. */
export function dataOpsEntries(property: PropertyDTO): MenuInput[] {
  if (!writable(property)) return [];
  const open = (mode: "fill" | "link" | "update") => () =>
    setTimeout(() =>
      openDataOps({ databaseId: property.databaseId, mode, propertyId: property.id }),
    );
  return [
    property.type === "relation"
      ? {
          type: "item",
          label: "Auto-link relation…",
          icon: <Workflow size={15} />,
          onSelect: open("link"),
        }
      : {
          type: "item",
          label: "Fill from another database…",
          icon: <Database size={15} />,
          onSelect: open("fill"),
        },
    TEXTUAL.has(property.type)
      ? {
          type: "item",
          label: "Find and replace…",
          icon: <Search size={15} />,
          onSelect: open("update"),
        }
      : property.type !== "relation" && {
          type: "item",
          label: "Set for every row…",
          icon: <SquarePen size={15} />,
          onSelect: open("update"),
        },
  ];
}
