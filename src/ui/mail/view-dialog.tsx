"use client";

import { ApiError, apiDelete, apiPatch, apiPost } from "@/lib/fetcher";
import type { AccountDTO, LabelDTO, ViewDTO, ViewInput } from "@/lib/mail/types";
import { type ViewState, filterChips } from "@/lib/mail/ui";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { Input } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { LabelChip } from "./bits";
import { FilterBar } from "./toolbar";

const ICONS = ["📥", "⭐", "💼", "🧑‍💼", "🐛", "✈️", "💬", "🧾", "📣", "🔔", "🎯", "🔥"];

/**
 * Saving a view: a name, an emoji, and the filter you are looking at (editable right here).
 * A view is how you split the inbox into focus areas, and it is also a table you can group.
 */
export function ViewDialog({
  open,
  view,
  initial,
  labels,
  accounts,
  onClose,
  onSaved,
  onDeleted,
}: {
  open: boolean;
  /** The view being edited; null makes a new one from `initial`. */
  view: ViewDTO | null;
  initial: ViewState;
  labels: LabelDTO[];
  accounts: AccountDTO[];
  onClose: () => void;
  onSaved: (view: ViewDTO) => void;
  onDeleted: (id: string) => void;
}) {
  const [name, setName] = useState("");
  const [icon, setIcon] = useState<string | null>(null);
  const [state, setState] = useState<ViewState>(initial);
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const confirm = useConfirm();

  useEffect(() => {
    if (!open) return;
    setName(view?.name ?? "");
    setIcon(view?.icon ?? null);
    setState(initial);
    // biome-ignore lint/correctness/useExhaustiveDependencies: reset only when it opens
  }, [open]);

  const save = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    const body: ViewInput = {
      name: name.trim(),
      icon,
      layout: state.layout,
      filter: state.filter,
      sort: state.sort,
      group: state.group,
      columns: state.columns,
    };
    try {
      const res = view
        ? await apiPatch<{ view: ViewDTO }>(`/api/mail/views/${view.id}`, body)
        : await apiPost<{ view: ViewDTO }>("/api/mail/views", body);
      onSaved(res.view);
      onClose();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t save that view", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!view) return;
    if (!(await confirm({ title: `Delete “${view.name}”?`, description: "Your mail isn’t touched." })))
      return;
    try {
      await apiDelete(`/api/mail/views/${view.id}`);
      onDeleted(view.id);
      onClose();
    } catch {
      toast("Couldn’t delete that view", { tone: "error" });
    }
  };

  const chips = filterChips(state.filter, { labels, accounts });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent maxWidth={520}>
        <DialogHeader
          title={view ? "Edit view" : "New view"}
          description="A view is a filter you keep: recruiting, customers, bugs, travel."
        />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <DialogBody className="space-y-4">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Name this view"
              aria-label="View name"
              maxLength={40}
              // biome-ignore lint/a11y/noAutofocus: the first thing to do is name it
              autoFocus
            />
            <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Icon">
              {ICONS.map((i) => (
                <button
                  key={i}
                  type="button"
                  role="radio"
                  aria-checked={icon === i}
                  onClick={() => setIcon(icon === i ? null : i)}
                  className={`flex h-8 w-8 items-center justify-center rounded-[6px] text-[16px] hover:bg-[var(--bg-hover)] ${
                    icon === i ? "bg-[var(--accent-bg)]" : ""
                  }`}
                >
                  {i}
                </button>
              ))}
            </div>
            <div>
              <div className="mb-1.5 text-[13px] font-medium">Shows</div>
              <div className="rounded-[8px] border border-[var(--border)]">
                <FilterBar
                  state={state}
                  labels={labels}
                  accounts={accounts}
                  dirty={false}
                  isSavedView={false}
                  onFilter={(filter) => setState((s) => ({ ...s, filter }))}
                  onSave={() => undefined}
                  onReset={() => undefined}
                />
                {!chips.length ? (
                  <p className="px-3 py-2 text-[13px] text-[var(--text-tertiary)]">
                    Everything in {state.filter.folder === "all" ? "all mail" : `your ${state.filter.folder}`}.
                    Add a filter to narrow it.
                  </p>
                ) : null}
              </div>
              {labels.length ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <span className="text-[12px] text-[var(--text-tertiary)]">Quick add:</span>
                  {labels.slice(0, 6).map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() =>
                        setState((s) => ({
                          ...s,
                          filter: { ...s.filter, labelIds: [...new Set([...(s.filter.labelIds ?? []), l.id])] },
                        }))
                      }
                    >
                      <LabelChip label={l} auto={l.auto} />
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </DialogBody>
          <DialogFooter>
            {view ? (
              <Button variant="danger" className="mr-auto" onClick={remove}>
                Delete
              </Button>
            ) : null}
            <Button variant="subtle" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!name.trim()} loading={busy}>
              {view ? "Save" : "Create view"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
