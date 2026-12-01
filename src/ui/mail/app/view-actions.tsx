"use client";

import type { DatabaseStore } from "@/database/store";
import type { ViewDTO } from "@/database/types";
import { ViewIcon, viewIconString, viewIconValue } from "@/database/ui/view-icon";
import { ApiError, apiDelete, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { IconPicker } from "@/ui/emoji-picker";
import { Copy, Database, Pencil, Trash2 } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { MenuItem, MenuSeparator } from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { folderOf } from "./model";

/** The items of a view's ⋯ menu, shared by the sidebar row and the header title. */
export function ViewMenuItems({
  store,
  view,
  onEdit,
}: {
  store: DatabaseStore;
  view: ViewDTO;
  onEdit: () => void;
}) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const folder = folderOf(view);
  const views = store.container?.views ?? [];

  const duplicate = async () => {
    try {
      const res = await apiPost<{ view: ViewDTO }>(`/api/views/${view.id}/duplicate`);
      await store.refresh();
      store.setViewId(res.view.id);
      // A copy of a folder is an ordinary view of the member's own.
      if (res.view.options?.mailFolder)
        await store.updateView(
          { options: { ...res.view.options, mailFolder: undefined } },
          res.view.id,
        );
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t duplicate the view", { tone: "error" });
    }
  };

  const remove = async () => {
    if (
      !(await confirm({
        title: `Delete the view “${view.name}”?`,
        description: "The emails stay where they are; only this way of looking at them goes.",
        confirmLabel: "Delete view",
      }))
    )
      return;
    try {
      const next =
        views.find((v) => v.id !== view.id && folderOf(v) === "inbox") ??
        views.find((v) => v.id !== view.id);
      await apiDelete(`/api/views/${view.id}`);
      await store.refresh();
      if (next) store.setViewId(next.id);
      toast("View deleted");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t delete the view", { tone: "error" });
    }
  };

  return (
    <>
      <MenuItem icon={<Pencil size={15} />} onSelect={onEdit}>
        Rename
      </MenuItem>
      <MenuItem icon={<Copy size={15} />} onSelect={() => void duplicate()}>
        Duplicate
      </MenuItem>
      <MenuItem
        icon={<Database size={15} />}
        onSelect={() => window.open(`/${store.container?.pageId}?v=${view.id}`, "_blank")}
      >
        Open as database
      </MenuItem>
      {folder && folder !== "inbox" ? null : (
        <>
          <MenuSeparator />
          <MenuItem
            icon={<Trash2 size={15} />}
            destructive
            disabled={views.length <= 1 || folder === "inbox"}
            onSelect={() => void remove()}
          >
            Delete view
          </MenuItem>
        </>
      )}
    </>
  );
}

/** Name and icon of a view. */
export function ViewEditDialog({
  store,
  view,
  open,
  onClose,
}: {
  store: DatabaseStore;
  view: ViewDTO | null;
  open: boolean;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [icon, setIcon] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    if (!open || !view) return;
    setName(view.name);
    setIcon(view.icon ?? null);
  }, [open, view]);
  if (!view) return null;
  const save = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    void store.updateView({ name: trimmed, icon }, view.id);
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent maxWidth={420} aria-describedby={undefined}>
        <DialogHeader title="Rename view" />
        <DialogBody>
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <Popover open={picking} onOpenChange={setPicking}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="Change icon"
                  className="easel-hover flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border)] hover:bg-[var(--bg-hover)]"
                >
                  <ViewIcon view={{ icon, layout: view.layout }} size={18} />
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="p-0">
                <IconPicker
                  value={viewIconValue(icon)}
                  onChange={(value) => {
                    setIcon(viewIconString(value));
                    setPicking(false);
                  }}
                  onRemove={() => {
                    setIcon(null);
                    setPicking(false);
                  }}
                />
              </PopoverContent>
            </Popover>
            <Input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="View name"
              maxLength={120}
              className="flex-1"
            />
          </form>
        </DialogBody>
        <DialogFooter>
          <Button variant="subtle" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" onClick={save} disabled={!name.trim()}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
