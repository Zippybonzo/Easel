"use client";

import type { AiModelRef } from "@/ai/types";
import { ApiError } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { useEffect, useMemo, useState } from "react";
import { CatalogBrowser } from "./catalog-browser";
import { useCatalog } from "./use-catalog";

/**
 * The catalog browser in a dialog, for choosing a workspace's models or the platform defaults.
 * Ids that have left the catalog are shown as retired and dropped on save.
 */
export function ModelSelectionDialog({
  open,
  onOpenChange,
  title,
  description,
  initial,
  snapshots = [],
  saveLabel = "Save models",
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  initial: string[];
  /** What is known about the initial models, so retired ones can still be named. */
  snapshots?: AiModelRef[];
  saveLabel?: string;
  onSave: (ids: string[]) => Promise<void>;
}) {
  const state = useCatalog();
  const [ids, setIds] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setIds(initial);
      setError(null);
    }
    // Reset only when the dialog opens: edits in progress must survive a parent re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const inCatalog = useMemo(
    () => new Set(state.catalog?.models.map((m) => m.id) ?? []),
    [state.catalog],
  );
  const retired = useMemo(
    () =>
      state.catalog
        ? ids
            .filter((id) => !inCatalog.has(id))
            .map(
              (id) =>
                snapshots.find((m) => m.id === id) ??
                ({ id, name: id.split("/").pop() ?? id, free: false } as AiModelRef),
            )
        : [],
    [ids, inCatalog, snapshots, state.catalog],
  );
  const changed = ids.length !== initial.length || ids.some((id, i) => id !== initial[i]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await onSave(ids.filter((id) => inCatalog.has(id)));
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        maxWidth={1120}
        fullScreenOnMobile
        className="flex h-[min(88dvh,820px)] flex-col sm:h-[min(88vh,820px)]"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => {
          // With a model's details open, Escape closes those, not the whole dialog.
          if (document.querySelector("[data-catalog-details]")) e.preventDefault();
        }}
      >
        <DialogHeader title={title} description={description} />
        <CatalogBrowser
          state={state}
          className="min-h-0 flex-1"
          selection={{ ids, onChange: setIds, retired }}
        />
        {error ? (
          <p
            role="alert"
            className="border-t border-[var(--border)] px-5 py-2 text-[13px] text-[var(--danger-text)]"
          >
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="subtle" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {/* Without the catalog nothing can be told from retired, and save would drop it all. */}
          <Button
            variant="primary"
            onClick={save}
            loading={saving}
            disabled={!changed || !state.catalog}
          >
            {saveLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
