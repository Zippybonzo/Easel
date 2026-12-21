"use client";

import {
  AUTOMATION_LIMITS,
  AUTOMATION_MATCHES,
  type AutomationInput,
  COOLDOWNS,
  type ChatAutomation,
  automationProblem,
  matchKeyword,
  normaliseKeywords,
} from "@/lib/chat/automations";
import type { ChatRoomSummary } from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { ApiError, PLAN_REQUIRED_EVENT, apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { Check, EyeOff, Pencil, Plus, Sparkles, Trash2, X, Zap } from "@/ui/icons";
import { Input, Select, Switch, Textarea } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { recall, remember } from "./panels";

type View = {
  automations: ChatAutomation[];
  entitled: boolean;
  canManage: boolean;
  canManageAll: boolean;
  ai: { available: boolean; reason: string | null };
};

type Draft = AutomationInput & { scope: "room" | "all"; enabled: boolean; includeDms: boolean };

const blank = (): Draft => ({
  name: "",
  keywords: [],
  match: "word",
  reply: "text",
  visibility: "public",
  text: "",
  prompt: "",
  cooldownSeconds: AUTOMATION_LIMITS.cooldown.default,
  scope: "room",
  enabled: true,
  includeDms: false,
});

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/**
 * A conversation's automations (Slackbot-style): list them, switch them on and off, and write
 * new ones. Rules for every channel show here too, read-only unless you are an admin.
 */
export function AutomationsDialog({
  open,
  onOpenChange,
  room,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  room: ChatRoomSummary;
}) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const [view, setView] = useState<View | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const cacheKey = `automations:${room.id}`;
  const load = () =>
    apiGet<View>(`/api/chat/rooms/${room.id}/automations`)
      .then((v) => {
        setView(remember(cacheKey, v));
        setFailed(false);
      })
      .catch(() => setFailed(true));

  useEffect(() => {
    if (!open) return;
    setView(recall<View>(cacheKey));
    setFailed(false);
    setEditing(null);
    void load();
  }, [open, room.id]);

  const upgrade = () =>
    window.dispatchEvent(
      new CustomEvent(PLAN_REQUIRED_EVENT, {
        detail: {
          message: "Automations aren’t part of this workspace’s plan.",
          feature: "automations",
        },
      }),
    );

  /** Change the list on screen and what's remembered of it. */
  const change = (next: (list: ChatAutomation[]) => ChatAutomation[]) =>
    setView((v) => v && remember(cacheKey, { ...v, automations: next(v.automations) }));
  const replace = (a: ChatAutomation) => change((list) => list.map((x) => (x.id === a.id ? a : x)));

  const toggle = async (a: ChatAutomation, enabled: boolean) => {
    setBusy(a.id);
    // The switch moves at once and goes back if the server says no.
    replace({ ...a, enabled });
    try {
      const { automation } = await apiPatch<{ automation: ChatAutomation }>(
        `/api/chat/automations/${a.id}`,
        { enabled },
      );
      replace(automation);
    } catch (e) {
      replace(a);
      toast(errorText(e, "Couldn’t change that"), { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const remove = async (a: ChatAutomation) => {
    if (
      !(await confirm({
        title: `Delete “${a.name}”?`,
        description: "It stops answering straight away. This can’t be undone.",
      }))
    )
      return;
    setBusy(a.id);
    try {
      await apiDelete(`/api/chat/automations/${a.id}`);
      change((list) => list.filter((x) => x.id !== a.id));
    } catch (e) {
      toast(errorText(e, "Couldn’t delete that"), { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const saved = (a: ChatAutomation) => {
    change((list) =>
      list.some((x) => x.id === a.id) ? list.map((x) => (x.id === a.id ? a : x)) : [...list, a],
    );
    setEditing(null);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={560}>
        {editing && view ? (
          <Editor
            room={room}
            view={view}
            id={editing.id}
            initial={editing.draft}
            onCancel={() => setEditing(null)}
            onSaved={saved}
          />
        ) : (
          <>
            <DialogHeader
              title="Automations"
              description="The bot answers when a message mentions a keyword: with text you write, or a reply an AI writes from your instructions. It can answer everyone, or only the person who set it off."
            />
            <DialogBody className="flex flex-col gap-2 px-3 sm:px-4">
              {failed && !view ? (
                <div className="p-3 text-[13px] text-[var(--danger-text)]">
                  Couldn’t load automations.{" "}
                  <button type="button" className="underline" onClick={() => void load()}>
                    Try again
                  </button>
                </div>
              ) : !view ? (
                <div className="p-3 text-[13px] text-[var(--text-tertiary)]">Loading…</div>
              ) : (
                <>
                  {!view.entitled ? (
                    <div className="easel-chat-auto-note">
                      <Zap size={16} className="mt-0.5 shrink-0" />
                      <div className="min-w-0 flex-1">
                        Chat automations come with a plan that includes Automations.
                      </div>
                      <Button size="sm" variant="softPrimary" onClick={upgrade}>
                        See plans
                      </Button>
                    </div>
                  ) : null}
                  {view.automations.length === 0 ? (
                    <div className="flex flex-col items-center gap-1 px-6 py-8 text-center">
                      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent-bg)] text-[var(--accent-text)]">
                        <Zap size={20} />
                      </span>
                      <div className="mt-1 text-[14px] font-medium">No automations yet</div>
                      <div className="max-w-[340px] text-[13px] text-[var(--text-secondary)]">
                        Answer “where’s the wifi password?” once, or quietly suggest “folks”
                        whenever someone says “guys”.
                      </div>
                    </div>
                  ) : (
                    view.automations.map((a) => (
                      <AutomationRow
                        key={a.id}
                        automation={a}
                        busy={busy === a.id}
                        canEdit={a.roomId === null ? view.canManageAll : view.canManage}
                        onToggle={(on) => void toggle(a, on)}
                        onEdit={() =>
                          setEditing({
                            id: a.id,
                            draft: {
                              name: a.name,
                              keywords: a.keywords,
                              match: a.match,
                              reply: a.reply,
                              visibility: a.visibility,
                              text: a.text,
                              prompt: a.prompt,
                              cooldownSeconds: a.cooldownSeconds,
                              scope: a.roomId === null ? "all" : "room",
                              enabled: a.enabled,
                              includeDms: a.includeDms,
                            },
                          })
                        }
                        onDelete={() => void remove(a)}
                      />
                    ))
                  )}
                </>
              )}
            </DialogBody>
            <DialogFooter>
              <Button variant="subtle" onClick={() => onOpenChange(false)}>
                Close
              </Button>
              {view?.canManage ? (
                <Button
                  variant="primary"
                  onClick={() =>
                    view.entitled ? setEditing({ id: null, draft: blank() }) : upgrade()
                  }
                >
                  <Plus size={14} />
                  New automation
                </Button>
              ) : null}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function AutomationRow({
  automation: a,
  busy,
  canEdit,
  onToggle,
  onEdit,
  onDelete,
}: {
  automation: ChatAutomation;
  busy: boolean;
  canEdit: boolean;
  onToggle: (on: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <div className={cn("easel-chat-auto-row", !a.enabled && "is-off")}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-[14px] font-medium">{a.name}</span>
          <Tag>
            {a.roomId === null ? (a.includeDms ? "Whole workspace" : "Every channel") : "Here"}
          </Tag>
          <Tag icon={a.reply === "ai" ? <Sparkles size={10} /> : undefined}>
            {a.reply === "ai" ? "AI reply" : "Text reply"}
          </Tag>
          {a.visibility === "private" ? (
            <Tag icon={<EyeOff size={10} />}>Only the asker</Tag>
          ) : null}
        </div>
        <div className="mt-1 flex flex-wrap gap-1">
          {a.keywords.slice(0, 8).map((k) => (
            <span key={k} className="easel-chat-auto-kw">
              {k}
            </span>
          ))}
          {a.keywords.length > 8 ? (
            <span className="text-[12px] text-[var(--text-tertiary)]">
              +{a.keywords.length - 8} more
            </span>
          ) : null}
        </div>
        <div className="mt-1 line-clamp-2 text-[12px] text-[var(--text-secondary)]">
          {a.reply === "ai" ? a.prompt : a.text}
        </div>
        {a.lastError ? (
          <div className="mt-1 text-[12px] text-[var(--danger-text)]">
            Last AI reply failed: {a.lastError}
          </div>
        ) : a.runCount ? (
          <div className="mt-1 text-[11px] text-[var(--text-tertiary)]">
            Answered {a.runCount} {a.runCount === 1 ? "time" : "times"}
          </div>
        ) : null}
      </div>
      {canEdit ? (
        <div className="flex shrink-0 items-center gap-1">
          <Switch
            checked={a.enabled}
            disabled={busy}
            onCheckedChange={onToggle}
            aria-label={`${a.name} is ${a.enabled ? "on" : "off"}`}
          />
          <Button size="icon" variant="subtle" aria-label={`Edit ${a.name}`} onClick={onEdit}>
            <Pencil size={14} />
          </Button>
          <Button size="icon" variant="danger" aria-label={`Delete ${a.name}`} onClick={onDelete}>
            <Trash2 size={14} />
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Tag({ children, icon }: { children: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--bg-hover)] px-1.5 py-px text-[11px] text-[var(--text-secondary)]">
      {icon}
      {children}
    </span>
  );
}

function Editor({
  room,
  view,
  id,
  initial,
  onCancel,
  onSaved,
}: {
  room: ChatRoomSummary;
  view: View;
  id: string | null;
  initial: Draft;
  onCancel: () => void;
  onSaved: (a: ChatAutomation) => void;
}) {
  const { toast } = useToast();
  const [draft, setDraft] = useState<Draft>(initial);
  const [word, setWord] = useState("");
  const [sample, setSample] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const aiOff = !view.ai.available;

  const addWords = (raw: string) => {
    const parts = raw.split(/[,\n]/);
    set({ keywords: normaliseKeywords([...draft.keywords, ...parts]) });
    setWord("");
  };

  const final: Draft = {
    ...draft,
    includeDms: draft.scope === "all" && draft.reply === "text" && draft.includeDms,
    keywords: normaliseKeywords(word.trim() ? [...draft.keywords, word] : draft.keywords),
  };
  const problem = automationProblem(final);
  const tried = sample.trim() ? matchKeyword(final, sample) : undefined;

  const save = async () => {
    if (problem) return toast(problem, { tone: "error" });
    setBusy(true);
    try {
      const { scope, ...input } = final;
      const res = id
        ? await apiPatch<{ automation: ChatAutomation }>(`/api/chat/automations/${id}`, input)
        : await apiPost<{ automation: ChatAutomation }>(`/api/chat/rooms/${room.id}/automations`, {
            ...input,
            scope,
          });
      onSaved(res.automation);
    } catch (e) {
      toast(errorText(e, "Couldn’t save that"), { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const minCool =
    draft.reply === "ai" ? AUTOMATION_LIMITS.cooldown.aiMin : AUTOMATION_LIMITS.cooldown.min;
  const cooldowns = COOLDOWNS.filter((c) => c.value >= minCool);
  const cooldownValue = cooldowns.some((c) => c.value === draft.cooldownSeconds)
    ? draft.cooldownSeconds
    : (cooldowns.find((c) => c.value >= draft.cooldownSeconds)?.value ?? cooldowns[0]!.value);

  return (
    <>
      <DialogHeader
        title={id ? "Edit automation" : "New automation"}
        description={
          draft.scope === "all"
            ? draft.includeDms
              ? "Watches every channel, DM and group chat in the workspace."
              : "Watches every channel in the workspace."
            : "Watches this conversation."
        }
      />
      <DialogBody className="flex flex-col gap-4 px-4 sm:px-5">
        <Labelled label="Name">
          <Input
            value={draft.name}
            maxLength={AUTOMATION_LIMITS.name}
            placeholder="Wifi password"
            onChange={(e) => set({ name: e.target.value })}
            autoFocus
          />
        </Labelled>

        <Labelled
          label="When a message mentions"
          hint="Press Enter or comma after each one. Capitals don’t matter."
        >
          <div className="easel-chat-auto-kwbox">
            {draft.keywords.map((k) => (
              <span key={k} className="easel-chat-auto-kw is-edit">
                {k}
                <button
                  type="button"
                  aria-label={`Remove ${k}`}
                  onClick={() => set({ keywords: draft.keywords.filter((x) => x !== k) })}
                >
                  <X size={10} />
                </button>
              </span>
            ))}
            <input
              data-bare
              value={word}
              maxLength={AUTOMATION_LIMITS.keyword}
              placeholder={draft.keywords.length ? "" : "wifi, password"}
              aria-label="Add a keyword"
              onChange={(e) => {
                const v = e.target.value;
                if (v.includes(",")) addWords(v);
                else setWord(v);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (word.trim()) addWords(word);
                } else if (e.key === "Backspace" && !word && draft.keywords.length)
                  set({ keywords: draft.keywords.slice(0, -1) });
              }}
              onBlur={() => word.trim() && addWords(word)}
            />
          </div>
          <Select
            className="mt-2"
            value={draft.match}
            onValueChange={(v) => set({ match: v as Draft["match"] })}
            options={AUTOMATION_MATCHES.map((m) => ({ value: m.value, label: m.label }))}
            aria-label="How keywords match"
          />
          <p className="mt-1 text-[12px] text-[var(--text-tertiary)]">
            {AUTOMATION_MATCHES.find((m) => m.value === draft.match)?.hint}
          </p>
        </Labelled>

        <Labelled label="The bot replies with">
          <div className="easel-chat-auto-seg" role="radiogroup" aria-label="Reply type">
            <SegButton
              on={draft.reply === "text"}
              onClick={() => set({ reply: "text" })}
              icon={<Pencil size={13} />}
            >
              Text I write
            </SegButton>
            <SegButton
              on={draft.reply === "ai"}
              disabled={aiOff && draft.reply !== "ai"}
              onClick={() => set({ reply: "ai" })}
              icon={<Sparkles size={13} />}
            >
              AI reply
            </SegButton>
          </div>
          {aiOff ? (
            <p className="mt-1 text-[12px] text-[var(--text-tertiary)]">
              AI replies are off: {view.ai.reason ?? "AI isn’t available"}.
            </p>
          ) : null}
          {draft.reply === "text" ? (
            <>
              <Textarea
                className="mt-2"
                rows={4}
                value={draft.text}
                maxLength={AUTOMATION_LIMITS.text}
                placeholder="Hi {user}! The wifi password is on the fridge."
                onChange={(e) => set({ text: e.target.value })}
              />
              <p className="mt-1 text-[12px] text-[var(--text-tertiary)]">
                {"{user}"} is who wrote the message, {"{channel}"} the conversation and{" "}
                {"{keyword}"} the word that matched. Markdown works.
              </p>
            </>
          ) : (
            <>
              <Textarea
                className="mt-2"
                rows={4}
                value={draft.prompt}
                maxLength={AUTOMATION_LIMITS.prompt}
                placeholder="Answer questions about our holiday policy: 25 days a year, book through People Ops. If you don’t know, say who to ask."
                onChange={(e) => set({ prompt: e.target.value })}
              />
              <p className="mt-1 text-[12px] text-[var(--text-tertiary)]">
                The AI reads these instructions and the recent messages here, and writes one short
                reply. It can’t open pages or see anything outside this conversation. Replies count
                towards the workspace’s AI budget.
              </p>
            </>
          )}
        </Labelled>

        <Labelled label="Who sees the reply">
          <div className="easel-chat-auto-seg" role="radiogroup" aria-label="Who sees the reply">
            <SegButton
              on={draft.visibility === "public"}
              onClick={() => set({ visibility: "public" })}
            >
              Everyone here
            </SegButton>
            <SegButton
              on={draft.visibility === "private"}
              onClick={() => set({ visibility: "private" })}
              icon={<EyeOff size={13} />}
            >
              Only the asker
            </SegButton>
          </div>
        </Labelled>

        <div className="flex flex-wrap gap-4">
          <Labelled
            label={draft.visibility === "private" ? "Once per person every" : "At most once every"}
          >
            <Select
              value={String(cooldownValue)}
              onValueChange={(v) => set({ cooldownSeconds: Number(v) })}
              options={cooldowns.map((c) => ({ value: String(c.value), label: c.label }))}
              aria-label="Wait between replies"
            />
          </Labelled>
          {view.canManageAll && !id ? (
            <Labelled label="Watches">
              <Select
                value={draft.scope}
                onValueChange={(v) => set({ scope: v as Draft["scope"] })}
                options={[
                  { value: "room", label: "Just this conversation" },
                  { value: "all", label: "Whole workspace" },
                ]}
                aria-label="Where it watches"
              />
            </Labelled>
          ) : null}
          {view.canManageAll && draft.scope === "all" ? (
            <Labelled label="Also in DMs and groups">
              <div className="flex items-center gap-2 pt-1.5">
                <Switch
                  checked={draft.includeDms && draft.reply === "text"}
                  disabled={draft.reply !== "text"}
                  onCheckedChange={(on) => set({ includeDms: on })}
                  aria-label="Also watch DMs and group chats"
                />
                <span className="text-[12px] text-[var(--text-tertiary)]">
                  {draft.reply === "text"
                    ? "Text replies only. Nobody reads the messages: the bot just checks them for your keywords."
                    : "AI replies never read DMs."}
                </span>
              </div>
            </Labelled>
          ) : null}
        </div>

        <Labelled label="Try it" hint="Type a message to see whether it would set this off.">
          <Input
            value={sample}
            placeholder="what’s the wifi password?"
            onChange={(e) => setSample(e.target.value)}
          />
          {tried !== undefined ? (
            <p
              className={cn(
                "mt-1.5 flex items-center gap-1.5 text-[12px]",
                tried ? "text-[var(--accent-text)]" : "text-[var(--text-tertiary)]",
              )}
            >
              {tried ? (
                <>
                  <Check size={12} /> Matches “{tried}”
                </>
              ) : (
                "No match: the bot would stay quiet."
              )}
            </p>
          ) : null}
        </Labelled>
      </DialogBody>
      <DialogFooter>
        <Button variant="subtle" onClick={onCancel}>
          Back
        </Button>
        <Button variant="primary" onClick={() => void save()} loading={busy} disabled={!!problem}>
          {id ? "Save" : "Create"}
        </Button>
      </DialogFooter>
    </>
  );
}

function Labelled({
  label,
  hint,
  children,
}: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="mb-1.5 text-[13px] font-medium">{label}</div>
      {children}
      {hint ? <p className="mt-1 text-[12px] text-[var(--text-tertiary)]">{hint}</p> : null}
    </div>
  );
}

function SegButton({
  on,
  disabled,
  onClick,
  icon,
  children,
}: {
  on: boolean;
  disabled?: boolean;
  onClick: () => void;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      disabled={disabled}
      onClick={onClick}
      className={cn("easel-chat-auto-segbtn", on && "is-on")}
    >
      {icon}
      {children}
    </button>
  );
}
