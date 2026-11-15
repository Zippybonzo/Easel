"use client";

import { cn } from "@/lib/cn";
import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { Icon } from "@/ui/icon";
import { Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { STARTERS, type StarterKind } from "../../app-starters";
import type { AppDTO } from "../../apps";
import type { InterfaceDTO } from "../../interfaces";
import { basePost } from "../api";
import { useBase } from "../context";

/**
 * Starting an app. Every choice but "Blank" builds a complete app from the chosen table, so
 * the first thing a person sees is something that already works.
 */
export function NewAppDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (app: AppDTO, pages: InterfaceDTO[]) => void;
}) {
  const { baseId, bundle } = useBase();
  const { toast } = useToast();
  const tables = [...bundle.tables].sort((a, b) => a.position - b.position);
  const [kind, setKind] = useState<StarterKind>("table");
  const [tableId, setTableId] = useState(tables[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setKind(tables.length ? "table" : "blank");
      setTableId((t) => (tables.some((x) => x.id === t) ? t : (tables[0]?.id ?? "")));
    }
  }, [open]);
  const create = async () => {
    setBusy(true);
    try {
      const res = await basePost<{ app: AppDTO; pages: InterfaceDTO[] }>(
        `/api/bases/${baseId}/apps`,
        { starter: { kind, tableId: kind === "blank" ? null : tableId || null } },
      );
      onCreated(res.app, res.pages);
      onOpenChange(false);
    } catch (e) {
      toast((e as Error).message || "Could not create the app", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={560}>
        <DialogHeader
          title="New app"
          description="An app is a set of pages over this base that you can publish at its own address."
        />
        <DialogBody>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Start from">
            {STARTERS.map((s) => {
              const chosen = kind === s.kind;
              const unavailable = s.kind !== "blank" && !tables.length;
              return (
                <button
                  key={s.kind}
                  type="button"
                  role="radio"
                  aria-checked={chosen}
                  disabled={unavailable}
                  onClick={() => setKind(s.kind)}
                  onDoubleClick={() => void create()}
                  className={cn(
                    "easel-hover flex items-start gap-3 rounded-[10px] p-3 text-left disabled:opacity-40",
                    chosen
                      ? "bg-[var(--accent-bg)] shadow-[inset_0_0_0_2px_var(--accent)]"
                      : "shadow-[inset_0_0_0_1px_var(--border-strong)] hover:bg-[var(--bg-hover)]",
                  )}
                >
                  <span
                    className={cn(
                      "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px]",
                      chosen
                        ? "bg-[var(--accent-fill)] text-white"
                        : "bg-[var(--bg-hover)] text-[var(--text-secondary)]",
                    )}
                  >
                    <Icon name={s.icon} size={16} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[14px] font-medium">{s.label}</span>
                    <span className="mt-0.5 block text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
                      {s.description}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          {kind !== "blank" && tables.length ? (
            <label className="mt-4 block">
              <span className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                Build it from
              </span>
              <Select
                value={tableId}
                onValueChange={setTableId}
                options={tables.map((t) => ({ value: t.id, label: t.name }))}
                className="h-8 w-full shadow-[inset_0_0_0_1px_var(--border-strong)]"
              />
              <span className="mt-1 block text-[12px] text-[var(--text-tertiary)]">
                Pages, columns, charts and the form are picked from this table’s fields. You can
                change all of it afterwards.
              </span>
            </label>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="subtle" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void create()}>
            Create app
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
