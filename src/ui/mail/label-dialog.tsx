"use client";

import { cn } from "@/lib/cn";
import { chipVar } from "@/lib/colors";
import { ApiError, apiDelete, apiPatch, apiPost } from "@/lib/fetcher";
import { LABEL_COLORS, type LabelDTO, type LabelInput } from "@/lib/mail/types";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { Check, Sparkles } from "@/ui/icons";
import { Field, Input, Switch, Textarea } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { LabelChip } from "./bits";

const EXAMPLE = "e.g. Recruiting: emails from candidates, recruiters or about hiring";

/**
 * Making or editing a label. An Auto label has a description; once it does, new mail that fits
 * is filed under it by the AI, and you can see (and undo) every one it files.
 */
export function LabelDialog({
  open,
  label,
  ai,
  onClose,
  onSaved,
  onDeleted,
  startAuto,
}: {
  open: boolean;
  label: LabelDTO | null;
  ai: boolean;
  /** A new label starts as an Auto label (the "Auto label" button). */
  startAuto?: boolean;
  onClose: () => void;
  onSaved: (label: LabelDTO) => void;
  onDeleted: (id: string) => void;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>("blue");
  const [auto, setAuto] = useState(false);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const confirm = useConfirm();

  useEffect(() => {
    if (!open) return;
    setName(label?.name ?? "");
    setColor(label?.color ?? LABEL_COLORS[Math.floor(Math.random() * LABEL_COLORS.length)]!);
    setAuto(label?.auto ?? (!!startAuto && ai));
    setDescription(label?.description ?? "");
  }, [open, label, startAuto, ai]);

  const valid = name.trim().length > 0 && (!auto || description.trim().length > 0);

  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    const body: LabelInput = {
      name: name.trim(),
      color,
      auto,
      description: auto ? description.trim() : null,
    };
    try {
      const res = label
        ? await apiPatch<{ label: LabelDTO }>(`/api/mail/labels/${label.id}`, body)
        : await apiPost<{ label: LabelDTO }>("/api/mail/labels", body);
      onSaved(res.label);
      onClose();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t save that label", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!label) return;
    const ok = await confirm({
      title: `Delete “${label.name}”?`,
      description: "It comes off every conversation. The mail itself stays put.",
    });
    if (!ok) return;
    try {
      await apiDelete(`/api/mail/labels/${label.id}`);
      onDeleted(label.id);
      onClose();
    } catch {
      toast("Couldn’t delete that label", { tone: "error" });
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent maxWidth={460}>
        <DialogHeader
          title={label ? "Edit label" : "New label"}
          description="Labels sort mail the way tags sort a database."
        />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <DialogBody className="space-y-4">
            <div className="flex items-center gap-3">
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Label name"
                aria-label="Label name"
                maxLength={40}
                autoFocus
              />
              <LabelChip label={{ name: name.trim() || "Preview", color }} auto={auto} />
            </div>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Colour">
              {LABEL_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={color === c}
                  aria-label={c}
                  onClick={() => setColor(c)}
                  className={cn(
                    "flex h-6 w-6 items-center justify-center rounded-full transition-shadow duration-(--dur-fade)",
                    color === c
                      ? "shadow-[0_0_0_2px_var(--bg-primary),0_0_0_4px_var(--accent)]"
                      : "hover:shadow-[0_0_0_2px_var(--border-strong)]",
                  )}
                  style={{ background: chipVar(c) }}
                >
                  {color === c ? <Check size={12} /> : null}
                </button>
              ))}
            </div>
            <div className="rounded-[8px] border border-[var(--border)] px-3 py-1">
              <Field
                label={
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles size={14} /> Auto label
                  </span>
                }
                description={
                  ai
                    ? "Describe it and new mail that fits is filed here for you."
                    : "Turn on AI for this workspace to let it file mail for you."
                }
              >
                <Switch
                  checked={auto}
                  onCheckedChange={setAuto}
                  disabled={!ai}
                  aria-label="Auto label"
                />
              </Field>
              {auto ? (
                <div className="pb-3">
                  <Textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={EXAMPLE}
                    aria-label="What belongs under this label"
                    rows={3}
                    maxLength={400}
                  />
                </div>
              ) : null}
            </div>
          </DialogBody>
          <DialogFooter>
            {label ? (
              <Button variant="danger" className="mr-auto" onClick={remove}>
                Delete
              </Button>
            ) : null}
            <Button variant="subtle" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!valid} loading={busy}>
              {label ? "Save" : "Create label"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
