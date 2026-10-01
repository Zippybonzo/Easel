"use client";

import { apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { Copy, Trash2, X } from "lucide-react";
import type { DatabaseStore } from "../store";
import { PropertyCell } from "./cells";
import { deleteRows, duplicateRows, rowActionMessage } from "./row-operations";

export function BulkActionBar({
  store,
  selected,
  onClear,
}: {
  store: DatabaseStore;
  selected: string[];
  onClear: () => void;
}) {
  const { database, refresh } = store;
  const { toast } = useToast();

  return (
    <div
      className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-[6px] bg-[#2f3437] px-3 py-2 text-[13px] text-white/90 easel-fade-up"
      style={{ boxShadow: "var(--shadow-popover)" }}
      role="toolbar"
    >
      <span className="font-medium">{selected.length} selected</span>
      <Menu>
        <MenuTrigger asChild>
          <button type="button" className="rounded-[4px] px-2 py-1 hover:bg-white/10">
            Edit property
          </button>
        </MenuTrigger>
        <MenuContent>
          <MenuLabel>Set a property</MenuLabel>
          {(database?.properties ?? [])
            .filter((p) => !["title", "formula", "rollup", "unique_id", "button"].includes(p.type))
            .map((p) => (
              <MenuItem
                key={p.id}
                onSelect={async () => {
                  const core = (await import("../properties/registry")).propertyType(p.type);
                  await apiPost(`/api/databases/${database!.pageId}/bulk-update`, {
                    pageIds: selected,
                    values: { [p.id]: core.empty() },
                  });
                  refresh();
                  toast(`Cleared ${p.name} on ${selected.length} rows`);
                }}
              >
                Clear {p.name}
              </MenuItem>
            ))}
        </MenuContent>
      </Menu>
      <button
        type="button"
        className="flex items-center gap-1 rounded-[4px] px-2 py-1 hover:bg-white/10"
        onClick={async () => {
          await duplicateRows(database!.pageId, selected);
          refresh();
          onClear();
          toast(rowActionMessage("duplicate", selected.length));
        }}
      >
        <Copy size={13} /> Duplicate
      </button>
      <button
        type="button"
        className="flex items-center gap-1 rounded-[4px] px-2 py-1 text-[#ff7369] hover:bg-white/10"
        onClick={async () => {
          await deleteRows(database!.pageId, selected);
          refresh();
          onClear();
          toast(rowActionMessage("delete", selected.length));
        }}
      >
        <Trash2 size={13} /> Delete
      </button>
      <button
        type="button"
        className="rounded-[4px] p-1 hover:bg-white/10"
        onClick={onClear}
        aria-label="Clear selection"
      >
        <X size={14} />
      </button>
    </div>
  );
}
