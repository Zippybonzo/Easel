"use client";

import { cn } from "@/lib/cn";
import { chipTextVar, chipVar } from "@/lib/colors";
import { ApiError, apiDelete, apiPatch, apiPost } from "@/lib/fetcher";
import { LABEL_COLORS, type LabelDTO, type LabelInput } from "@/lib/mail/types";
import { shortDate } from "@/lib/mail/ui";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Dialog, DialogContent } from "@/ui/dialog";
import { Check, History, Loader2, RefreshCw, Search, Sparkles, Wand2, X } from "@/ui/icons";
import { Input, Switch, Textarea } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { mailBootstrapSnapshot } from "./unread";

const EXAMPLE =
  "e.g. Hiring: emails from candidates and recruiters, interview scheduling and offers. Not job-board newsletters.";

type PreviewItem = {
  threadId: string;
  subject: string;
  from: string;
  snippet: string;
  date: string;
  matched: boolean;
  reason: string;
};

type Version = { description: string; matched: number; scanned: number };

const senderName = (from: string) => from.replace(/\s*<[^>]+>\s*$/, "").trim() || from;

/**
 * Making or editing a label. An Auto label is a small prompt: say what belongs, scan real mail
 * to see what it would catch (and why), mark the ones it gets wrong, and let the AI rewrite the
 * description from those marks, as many rounds as it takes. Every round is kept as a version to
 * go back to. Nothing is filed until Save, and then the emails you confirmed are labelled at once.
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
  onClose: () => void;
  onSaved: (label: LabelDTO) => void;
  onDeleted: (id: string) => void;
  /** A new label starts as an Auto label (the "Auto label" button). */
  startAuto?: boolean;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>("blue");
  const [auto, setAuto] = useState(false);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const confirm = useConfirm();
  const boot = mailBootstrapSnapshot();

  // ── The workbench ──
  const [scope, setScope] = useState<"inbox" | "all">("inbox");
  const [items, setItems] = useState<PreviewItem[] | null>(null);
  const [scannedWith, setScannedWith] = useState<string | null>(null);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [scanning, setScanning] = useState(false);
  const [refining, setRefining] = useState(false);
  const [note, setNote] = useState("");
  const [feedback, setFeedback] = useState<Map<string, boolean>>(new Map());
  const [versions, setVersions] = useState<Version[]>([]);
  const [tab, setTab] = useState<"matched" | "other">("matched");
  const [lastChange, setLastChange] = useState<string | null>(null);
  const scanId = useRef(0);

  useEffect(() => {
    if (!open) return;
    setName(label?.name ?? "");
    setColor(label?.color ?? LABEL_COLORS[Math.floor(Math.random() * LABEL_COLORS.length)]!);
    setAuto(label?.auto ?? (!!startAuto && ai));
    setDescription(label?.description ?? "");
    setItems(null);
    setScannedWith(null);
    setNextOffset(null);
    setFeedback(new Map());
    setVersions([]);
    setNote("");
    setLastChange(null);
    setTab("matched");
  }, [open, label, startAuto, ai]);

  const valid = name.trim().length > 0 && (!auto || description.trim().length > 0);
  const stale = !!items && scannedWith !== description.trim();

  const scan = async (more = false) => {
    const text = description.trim();
    if (!text || scanning) return;
    const id = ++scanId.current;
    setScanning(true);
    try {
      const res = await apiPost<{ items: PreviewItem[]; nextOffset: number | null; model: string }>(
        "/api/mail/labels/preview",
        { name: name.trim(), description: text, scope, offset: more ? (nextOffset ?? 0) : 0 },
      );
      if (id !== scanId.current) return;
      const list = more && !stale ? [...(items ?? []), ...res.items] : res.items;
      setItems(list);
      setScannedWith(text);
      setNextOffset(res.nextOffset);
      const matched = list.filter((i) => i.matched).length;
      setVersions((prev) => {
        const rest = prev.filter((v) => v.description !== text);
        return [...rest, { description: text, matched, scanned: list.length }].slice(-8);
      });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t preview the label", { tone: "error" });
    } finally {
      if (id === scanId.current) setScanning(false);
    }
  };

  const refine = async () => {
    if (!name.trim() || refining) return;
    setRefining(true);
    try {
      const res = await apiPost<{ description: string; summary: string }>(
        "/api/mail/labels/refine",
        {
          name: name.trim(),
          description: description.trim(),
          feedback: [...feedback].map(([threadId, belongs]) => ({ threadId, belongs })),
          note: note.trim() || null,
        },
      );
      // The current text is kept as a version before it's replaced, so nothing is lost.
      const before = description.trim();
      if (before)
        setVersions((prev) =>
          prev.some((v) => v.description === before)
            ? prev
            : [...prev, { description: before, matched: -1, scanned: 0 }].slice(-8),
        );
      setDescription(res.description);
      setLastChange(res.summary || null);
      setNote("");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn’t rewrite the description", {
        tone: "error",
      });
    } finally {
      setRefining(false);
    }
  };

  const mark = (threadId: string, belongs: boolean | null) =>
    setFeedback((prev) => {
      const next = new Map(prev);
      if (belongs === null || prev.get(threadId) === belongs) next.delete(threadId);
      else next.set(threadId, belongs);
      return next;
    });

  // What Save files straight away: what the AI matched (unless you said no) and what you said yes to.
  const toApply = useMemo(
    () =>
      auto && items && !stale
        ? items.filter((i) => feedback.get(i.threadId) ?? i.matched).map((i) => i.threadId)
        : [],
    [auto, items, stale, feedback],
  );

  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    const body: LabelInput & { apply?: string[] } = {
      name: name.trim(),
      color,
      auto,
      description: auto ? description.trim() : null,
      ...(toApply.length ? { apply: toApply } : {}),
    };
    try {
      const res = label
        ? await apiPatch<{ label: LabelDTO }>(`/api/mail/labels/${label.id}`, body)
        : await apiPost<{ label: LabelDTO }>("/api/mail/labels", body);
      if (toApply.length)
        toast(
          `Labelled ${toApply.length} ${toApply.length === 1 ? "email" : "emails"} as ${name.trim()}`,
        );
      window.dispatchEvent(new CustomEvent("easel:mail-changed"));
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

  const wide = auto && ai;
  const matched = items?.filter((i) => i.matched) ?? [];
  const others = items?.filter((i) => !i.matched) ?? [];
  const shown = tab === "matched" ? matched : others;
  const marks = feedback.size;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        maxWidth={wide ? 1100 : 480}
        hideClose
        className={cn(wide && "h-[min(760px,88vh)]")}
        aria-describedby={undefined}
      >
        <form
          className="flex h-full min-h-0 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className={cn("flex min-h-0 flex-1", !wide && "flex-col")}>
            {/* ── The label ── */}
            <div
              className={cn(
                "flex min-h-0 flex-col overflow-y-auto easel-scroll",
                wide ? "w-[420px] shrink-0 border-r border-[var(--border)]" : "w-full",
              )}
            >
              <div className="flex items-center gap-2 px-6 pb-1 pt-5">
                <DialogPrimitive.Title className="text-[16px] font-semibold">
                  {label ? "Edit label" : auto ? "New Auto label" : "New label"}
                </DialogPrimitive.Title>
                <DialogPrimitive.Close asChild>
                  <button
                    type="button"
                    aria-label="Close"
                    className="ml-auto flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
                  >
                    <X size={16} />
                  </button>
                </DialogPrimitive.Close>
              </div>

              <div className="space-y-5 px-6 pb-6 pt-3">
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <Input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Label name"
                      aria-label="Label name"
                      maxLength={40}
                      autoFocus
                      className="flex-1"
                    />
                    <span
                      className="inline-flex h-[24px] max-w-[140px] shrink-0 items-center gap-1 truncate rounded-[4px] px-1.5 text-[13px]"
                      style={{ background: chipVar(color), color: chipTextVar(color) }}
                    >
                      {auto ? <Sparkles size={11} className="opacity-70" /> : null}
                      {name.trim() || "Label"}
                    </span>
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
                          "flex h-5 w-5 items-center justify-center rounded-full transition-shadow",
                          color === c
                            ? "shadow-[0_0_0_2px_var(--bg-primary),0_0_0_3.5px_var(--text-secondary)]"
                            : "hover:shadow-[0_0_0_2px_var(--border-strong)]",
                        )}
                        style={{ background: chipVar(c) }}
                      >
                        {color === c ? <Check size={11} style={{ color: chipTextVar(c) }} /> : null}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-start gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-[14px] font-medium">
                      <Sparkles size={14} className="text-[var(--color-text-purple,#9065b0)]" />
                      Auto label
                    </span>
                    <span className="mt-0.5 block text-[13px] leading-snug text-[var(--text-secondary)]">
                      {ai
                        ? "AI files new mail here when it fits what you describe."
                        : "Turn on AI for this workspace to let it file mail for you."}
                    </span>
                  </span>
                  <Switch
                    checked={auto}
                    onCheckedChange={setAuto}
                    disabled={!ai}
                    aria-label="Auto label"
                  />
                </label>

                {auto ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-medium text-[var(--text-secondary)]">
                        What belongs here
                      </span>
                      {description.trim() ? null : (
                        <button
                          type="button"
                          disabled={!name.trim() || refining}
                          onClick={() => void refine()}
                          className="easel-hover inline-flex h-6 items-center gap-1 rounded-[5px] px-1.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                        >
                          {refining ? (
                            <Loader2 size={12} className="easel-spin" />
                          ) : (
                            <Wand2 size={12} />
                          )}
                          Draft from the name
                        </button>
                      )}
                    </div>
                    <Textarea
                      value={description}
                      onChange={(e) => {
                        setDescription(e.target.value);
                        setLastChange(null);
                      }}
                      placeholder={EXAMPLE}
                      aria-label="What belongs under this label"
                      rows={wide ? 7 : 4}
                      maxLength={2000}
                      className="text-[14px] leading-relaxed"
                    />
                    {lastChange ? (
                      <p className="flex items-start gap-1.5 text-[12px] text-[var(--text-tertiary)]">
                        <Wand2 size={12} className="mt-[2px] shrink-0" /> {lastChange}
                      </p>
                    ) : null}

                    {wide ? (
                      <div className="rounded-[8px] bg-[var(--bg-secondary)] p-2.5">
                        <p className="px-0.5 text-[12px] text-[var(--text-secondary)]">
                          {marks
                            ? `You’ve marked ${marks} ${marks === 1 ? "email" : "emails"}. Rewrite the description to fit them:`
                            : "Mark previewed emails ✓ or ✗, or say what to change, then rewrite:"}
                        </p>
                        <div className="mt-2 flex items-center gap-1.5">
                          <Input
                            value={note}
                            onChange={(e) => setNote(e.target.value)}
                            placeholder="e.g. leave out recruiter newsletters"
                            aria-label="What to change"
                            className="h-8 flex-1 bg-[var(--bg-primary)] text-[13px]"
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void refine();
                              }
                            }}
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="bg-[var(--bg-primary)]"
                            disabled={
                              !name.trim() ||
                              refining ||
                              (!marks && !note.trim() && !!description.trim())
                            }
                            onClick={() => void refine()}
                          >
                            {refining ? (
                              <Loader2 size={13} className="easel-spin" />
                            ) : (
                              <Wand2 size={13} />
                            )}
                            Rewrite
                          </Button>
                        </div>
                      </div>
                    ) : null}

                    {versions.length > 1 ? (
                      <div className="pt-1">
                        <p className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-tertiary)]">
                          <History size={12} /> Versions
                        </p>
                        <ol className="mt-1 flex flex-col">
                          {versions.map((v, i) => {
                            const current = v.description === description.trim();
                            return (
                              <li key={v.description}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDescription(v.description);
                                    setLastChange(null);
                                  }}
                                  className={cn(
                                    "easel-hover flex w-full items-start gap-2 rounded-[6px] px-1.5 py-1 text-left text-[12px] hover:bg-[var(--bg-hover)]",
                                    current && "bg-[var(--bg-hover)]",
                                  )}
                                >
                                  <span className="w-5 shrink-0 tabular-nums text-[var(--text-tertiary)]">
                                    v{i + 1}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">
                                    {v.description}
                                  </span>
                                  <span className="shrink-0 tabular-nums text-[var(--text-tertiary)]">
                                    {v.matched >= 0 ? `${v.matched}/${v.scanned}` : "—"}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ol>
                      </div>
                    ) : null}

                    {boot?.aiModel ? (
                      <p className="pt-1 text-[12px] text-[var(--text-tertiary)]">
                        Sorted by <span className="font-mono text-[11px]">{boot.aiModel}</span>
                        {boot.aiAdmin ? " · change it in Settings → AI → Mail model" : ""}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>

            {/* ── The preview ── */}
            {wide ? (
              <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--bg-secondary)]">
                <div className="flex items-center gap-2 px-5 pb-2 pt-5">
                  <span className="text-[14px] font-semibold">Preview</span>
                  <div className="ml-2 flex rounded-[6px] bg-[var(--bg-hover)] p-0.5 text-[12px]">
                    {(["inbox", "all"] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setScope(s)}
                        className={cn(
                          "rounded-[4px] px-2 py-0.5",
                          scope === s
                            ? "bg-[var(--bg-primary)] font-medium shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                            : "text-[var(--text-secondary)]",
                        )}
                      >
                        {s === "inbox" ? "Inbox" : "All mail"}
                      </button>
                    ))}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={items && !stale ? "outline" : "primary"}
                    className="ml-auto"
                    disabled={!description.trim() || scanning}
                    onClick={() => void scan()}
                  >
                    {scanning ? (
                      <Loader2 size={13} className="easel-spin" />
                    ) : items ? (
                      <RefreshCw size={13} />
                    ) : (
                      <Search size={13} />
                    )}
                    {items ? "Scan again" : "Scan my mail"}
                  </Button>
                </div>

                {!items ? (
                  <div className="flex flex-1 flex-col items-center justify-center px-10 text-center">
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--bg-primary)] text-[var(--text-tertiary)]">
                      <Sparkles size={18} />
                    </span>
                    <p className="mt-3 text-[14px] font-medium">See what it would catch</p>
                    <p className="mt-1 max-w-[340px] text-[13px] leading-relaxed text-[var(--text-secondary)]">
                      Describe the label, then scan your 20 newest emails. Each comes back matched
                      or not, with the AI’s reason. Mark the wrong ones and rewrite until it’s
                      right.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-3 border-b border-[var(--border)] px-5">
                      {(
                        [
                          ["matched", `Would be labelled · ${matched.length}`],
                          ["other", `Left alone · ${others.length}`],
                        ] as const
                      ).map(([key, text]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setTab(key)}
                          className={cn(
                            "-mb-px border-b-2 py-2 text-[13px]",
                            tab === key
                              ? "border-[var(--text-primary)] font-medium text-[var(--text-primary)]"
                              : "border-transparent text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]",
                          )}
                        >
                          {text}
                        </button>
                      ))}
                      {stale ? (
                        <span className="ml-auto rounded-[4px] bg-[var(--color-bg-orange)] px-1.5 py-0.5 text-[11px] text-[var(--color-text-orange)]">
                          Description changed: scan again
                        </span>
                      ) : null}
                    </div>
                    <ul
                      className={cn(
                        "min-h-0 flex-1 overflow-y-auto px-3 py-2 easel-scroll transition-opacity",
                        (stale || scanning) && "opacity-55",
                      )}
                    >
                      {shown.length ? (
                        shown.map((item) => (
                          <PreviewRow
                            key={item.threadId}
                            item={item}
                            verdict={feedback.get(item.threadId)}
                            onMark={(belongs) => mark(item.threadId, belongs)}
                          />
                        ))
                      ) : (
                        <li className="px-3 py-10 text-center text-[13px] text-[var(--text-tertiary)]">
                          {tab === "matched"
                            ? "Nothing in this batch fits. Scan more, or loosen the description."
                            : "Everything in this batch fits."}
                        </li>
                      )}
                      {nextOffset !== null && !stale ? (
                        <li className="px-2 py-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="subtle"
                            disabled={scanning}
                            onClick={() => void scan(true)}
                          >
                            {scanning ? <Loader2 size={13} className="easel-spin" /> : null}
                            Scan 20 older emails
                          </Button>
                        </li>
                      ) : null}
                    </ul>
                  </>
                )}
              </div>
            ) : null}
          </div>

          {/* ── Footer ── */}
          <div className="flex items-center gap-2 border-t border-[var(--border)] px-5 py-3">
            {label ? (
              <Button type="button" variant="danger" size="sm" onClick={remove}>
                Delete
              </Button>
            ) : null}
            {toApply.length ? (
              <span className="ml-auto text-[12px] text-[var(--text-tertiary)]">
                Saving also labels the {toApply.length} {toApply.length === 1 ? "email" : "emails"}{" "}
                above; new mail is labelled as it arrives.
              </span>
            ) : null}
            <Button
              type="button"
              variant="subtle"
              size="sm"
              className={toApply.length ? undefined : "ml-auto"}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={!valid} loading={busy}>
              {label ? "Save" : "Create label"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PreviewRow({
  item,
  verdict,
  onMark,
}: {
  item: PreviewItem;
  /** What the member said: belongs (true), doesn't (false), or nothing yet. */
  verdict: boolean | undefined;
  onMark: (belongs: boolean) => void;
}) {
  const wrong = verdict !== undefined && verdict !== item.matched;
  return (
    <li
      className={cn(
        "group/row flex items-start gap-3 rounded-[8px] px-2.5 py-2",
        wrong ? "bg-[var(--color-bg-red,rgba(253,235,236,1))]" : "hover:bg-[var(--bg-hover)]",
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-[13px] font-medium">{senderName(item.from)}</span>
          <span className="ml-auto shrink-0 text-[11px] tabular-nums text-[var(--text-tertiary)]">
            {shortDate(item.date)}
          </span>
        </div>
        <p className="truncate text-[13px]">{item.subject}</p>
        {item.reason ? (
          <p className="mt-0.5 flex items-start gap-1 text-[12px] leading-snug text-[var(--text-tertiary)]">
            <Sparkles
              size={11}
              className="mt-[2px] shrink-0 text-[var(--color-text-purple,#9065b0)]"
            />
            <span className="[text-wrap:pretty]">{item.reason}</span>
          </p>
        ) : null}
        {wrong ? (
          <p className="mt-0.5 text-[12px] font-medium text-[var(--color-text-red,#d44c47)]">
            {verdict ? "You said this belongs" : "You said this doesn’t belong"}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
        <Tooltip label="Belongs here">
          <button
            type="button"
            aria-label="Belongs here"
            aria-pressed={verdict === true}
            onClick={() => onMark(true)}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]",
              verdict === true && "bg-[var(--color-bg-green)] text-[var(--color-text-green)]",
            )}
          >
            <Check size={15} />
          </button>
        </Tooltip>
        <Tooltip label="Doesn’t belong">
          <button
            type="button"
            aria-label="Doesn’t belong"
            aria-pressed={verdict === false}
            onClick={() => onMark(false)}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]",
              verdict === false && "bg-[var(--color-bg-red)] text-[var(--color-text-red)]",
            )}
          >
            <X size={15} />
          </button>
        </Tooltip>
      </div>
    </li>
  );
}
