"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Dialog, DialogContent } from "@/ui/dialog";
import { Pencil, Play, Plus, Trash2, Users, Zap } from "@/ui/icons";
import { Switch } from "@/ui/inputs";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AiMark } from "..";
import { RowMeta } from "../connections/glyph";
import {
  HubCard,
  HubEmpty,
  HubGallery,
  HubHeader,
  HubList,
  HubRow,
  HubSection,
  PropertyList,
  PropertyRow,
} from "../hub/kit";
import { forgetSkills } from "./composer";
import { runSkillInPanel } from "./panel-state";

/**
 * The Skills tab: the person's skills and the workspace's shared ones, starter templates, and
 * the editor (name, when to use it, instructions, icon, shared or not). "Save as skill" from a
 * conversation arrives here as `?fromThread=<id>` and opens the editor on a drafted skill.
 * The hub's column and tabs come from the route (`AiHubScreen`); this is only what's inside.
 */

type Skill = {
  id: string;
  name: string;
  description: string;
  instructions: string;
  icon: string | null;
  shared: boolean;
  mine: boolean;
  canEdit: boolean;
};

type Draft = {
  id?: string;
  name: string;
  description: string;
  instructions: string;
  icon: string | null;
  shared: boolean;
};

const BLANK: Draft = { name: "", description: "", instructions: "", icon: null, shared: false };

export function SkillsScreen() {
  const ai = useAi();
  const params = useSearchParams();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<{
    skills: Skill[];
    templates: Omit<Draft, "shared">[];
    canShare: boolean;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [drafting, setDrafting] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await apiGet("/api/ai/skills"));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => void load(), [load]);

  const fromThread = params.get("fromThread");
  useEffect(() => {
    if (!fromThread) return;
    setDrafting(true);
    setEditing({ ...BLANK });
    apiPost<{ draft: Omit<Draft, "shared"> }>("/api/ai/skills/draft", { threadId: fromThread })
      .then(({ draft }) =>
        setEditing((current) => (current && !current.name ? { ...draft, shared: false } : current)),
      )
      .catch(() =>
        toast("Couldn’t draft a skill from that conversation. Write it yourself here.", {
          tone: "error",
        }),
      )
      .finally(() => setDrafting(false));
  }, [fromThread, toast]);

  const remove = async (skill: Skill) => {
    const ok = await confirm({
      title: `Delete “${skill.name}”?`,
      description: skill.shared
        ? "It’s shared, so it goes for everyone in the workspace."
        : undefined,
      confirmLabel: "Delete skill",
    });
    if (!ok) return;
    setData((d) => (d ? { ...d, skills: d.skills.filter((s) => s.id !== skill.id) } : d));
    try {
      await apiDelete(`/api/ai/skills/${skill.id}`);
      forgetSkills();
    } catch {
      toast("Couldn’t delete that skill", { tone: "error" });
      void load();
    }
  };

  if (!ai.can("agent")) return null;
  const mine = data?.skills.filter((s) => s.mine) ?? [];
  const shared = data?.skills.filter((s) => !s.mine) ?? [];

  const row = (skill: Skill) => (
    <HubRow
      key={skill.id}
      icon={skill.icon || <AiMark size={16} tone="violet" />}
      title={skill.name}
      description={skill.description || undefined}
      onClick={() => (skill.canEdit ? setEditing({ ...skill }) : runSkillInPanel(skill))}
      meta={<RowMeta>{skill.shared ? "Shared" : "Private"}</RowMeta>}
      trailing={
        <>
          <Button
            size="sm"
            variant="subtle"
            className="h-8"
            onClick={() => runSkillInPanel(skill)}
            aria-label={`Use ${skill.name}`}
          >
            <Play size={14} />
            <span className="hidden sm:inline">Use</span>
          </Button>
          {skill.canEdit ? (
            <>
              <IconAction label={`Edit ${skill.name}`} onClick={() => setEditing({ ...skill })}>
                <Pencil size={15} />
              </IconAction>
              <IconAction label={`Delete ${skill.name}`} onClick={() => void remove(skill)}>
                <Trash2 size={15} />
              </IconAction>
            </>
          ) : null}
        </>
      }
    />
  );

  return (
    <>
      <HubHeader
        icon={<Zap size={36} className="text-[var(--text-secondary)]" />}
        title="Skills"
        description="Things you often ask Easel Agent to do, saved so it can do them on command. Type / in a prompt to use one."
        actions={
          <Button variant="primary" onClick={() => setEditing({ ...BLANK })}>
            <Plus size={14} />
            New skill
          </Button>
        }
      />

      {failed ? (
        <HubEmpty
          title="Skills couldn’t be loaded"
          action={
            <Button variant="outline" size="sm" onClick={() => void load()}>
              Try again
            </Button>
          }
        />
      ) : !data ? (
        <div className="flex flex-col gap-1" aria-hidden>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[52px]" />
          ))}
        </div>
      ) : (
        <div className="ai-rise">
          <HubSection title="Your skills">
            {mine.length ? (
              <HubList>{mine.map(row)}</HubList>
            ) : (
              <HubEmpty
                title="No skills yet"
                description="Start from a template below, or save one from a conversation that went well."
              />
            )}
          </HubSection>
          {shared.length ? (
            <HubSection title="Shared with the workspace">
              <HubList>{shared.map(row)}</HubList>
            </HubSection>
          ) : null}
          <HubSection title="Start from a template" className="mt-10">
            <HubGallery>
              {data.templates.map((t) => (
                <HubCard
                  key={t.name}
                  icon={t.icon}
                  title={t.name}
                  description={t.description}
                  onClick={() => setEditing({ ...t, shared: false })}
                  footer={
                    <>
                      <Plus size={13} />
                      Use
                    </>
                  }
                />
              ))}
            </HubGallery>
          </HubSection>
        </div>
      )}

      {editing ? (
        <SkillEditor
          draft={editing}
          drafting={drafting}
          canShare={!!data?.canShare}
          onClose={() => setEditing(null)}
          onSaved={(skill) => {
            forgetSkills();
            setData((d) =>
              d
                ? {
                    ...d,
                    skills: [...d.skills.filter((s) => s.id !== skill.id), skill].sort((a, b) =>
                      a.name.localeCompare(b.name),
                    ),
                  }
                : d,
            );
            setEditing(null);
            toast(
              editing.id
                ? "Skill saved"
                : `“${skill.name}” is ready. Type / in the prompt to use it.`,
              {
                tone: "success",
              },
            );
          }}
        />
      ) : null}
    </>
  );
}

/** A quiet icon button for a row’s hover actions. */
function IconAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="easel-hover flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] outline-none hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]"
    >
      {children}
    </button>
  );
}

const bare =
  "w-full min-w-0 resize-none bg-transparent outline-none placeholder:text-[var(--text-quaternary)] [@media(pointer:coarse)]:text-[16px]";

/**
 * The skill as a small page in a dialog: an emoji, a title in page-title type, one line for when
 * to use it, sharing as a property, and the instructions as a borderless body that grows.
 */
function SkillEditor({
  draft,
  drafting,
  canShare,
  onClose,
  onSaved,
}: {
  draft: Draft;
  drafting: boolean;
  canShare: boolean;
  onClose: () => void;
  onSaved: (skill: Skill) => void;
}) {
  const [value, setValue] = useState(draft);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  // A draft that arrives while the dialog is open fills it, unless the person already typed.
  useEffect(() => setValue((v) => (v.name || v.instructions ? v : draft)), [draft]);

  // The instructions grow with what is written, like the body of a page.
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value.instructions]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name: value.name.trim(),
        description: value.description.trim(),
        instructions: value.instructions.trim(),
        icon: value.icon?.trim() || null,
        shared: value.shared,
      };
      const { skill } = value.id
        ? await apiPatch<{ skill: Skill }>(`/api/ai/skills/${value.id}`, payload)
        : await apiPost<{ skill: Skill }>("/api/ai/skills", payload);
      onSaved(skill);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn’t save the skill. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const ready = value.name.trim() && value.instructions.trim();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent maxWidth={680}>
        <DialogPrimitive.Title className="sr-only">
          {value.id ? "Edit skill" : "New skill"}
        </DialogPrimitive.Title>
        <DialogPrimitive.Description className="sr-only">
          Easel Agent sees the name and when to use it every time, and reads the instructions when
          it uses the skill.
        </DialogPrimitive.Description>
        <div className="flex max-h-[85dvh] flex-col">
          <div className="easel-scroll min-h-0 flex-1 overflow-y-auto px-5 pb-4 pt-10 sm:px-10 sm:pt-12">
            {drafting ? (
              <p className="mb-3 flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)]">
                <AiMark size={14} working />
                <span className="ai-shimmer">Drafting from your conversation…</span>
              </p>
            ) : null}
            {/* Until an emoji is typed, the icon a skill shows everywhere else: the squiggle. */}
            <span className="relative mb-2 block h-14 w-16">
              {value.icon ? null : (
                <span
                  className="pointer-events-none absolute inset-0 flex items-center justify-center"
                  aria-hidden
                >
                  <AiMark size={36} tone="violet" />
                </span>
              )}
              <input
                value={value.icon ?? ""}
                onChange={(e) => setValue({ ...value, icon: e.target.value.slice(0, 8) })}
                aria-label="Icon (an emoji)"
                className="easel-hover relative block h-14 w-16 rounded-[8px] bg-transparent text-center text-[40px] leading-none outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
              />
            </span>
            {/* The name, the line under it and the body read as a page: no field rings. */}
            <input
              data-bare=""
              value={value.name}
              onChange={(e) => setValue({ ...value, name: e.target.value })}
              placeholder="Untitled skill"
              aria-label="Name"
              maxLength={80}
              autoFocus
              className={cn(
                bare,
                "text-[length:var(--title-size)] font-bold leading-[1.2] tracking-[-0.01em]",
              )}
            />
            <textarea
              data-bare=""
              value={value.description}
              onChange={(e) =>
                setValue({ ...value, description: e.target.value.replace(/\n/g, " ") })
              }
              onKeyDown={(e) => {
                // One line of text that wraps: Enter moves on to the instructions.
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  body.current?.focus();
                }
              }}
              placeholder="When to use it, like “Draft my team’s weekly update”"
              aria-label="When to use it"
              maxLength={300}
              rows={1}
              className={cn(
                bare,
                "mt-2 block [field-sizing:content] text-[15px] leading-[1.5] text-[var(--text-secondary)]",
              )}
            />
            {canShare ? (
              <PropertyList className="mt-5">
                <PropertyRow
                  icon={<Users size={14} />}
                  label="Sharing"
                  hint="Everyone here can use it. Only you can change it."
                >
                  <label className="flex min-h-8 items-center gap-2 px-1.5 text-[14px]">
                    <Switch
                      checked={value.shared}
                      onCheckedChange={(shared) => setValue({ ...value, shared })}
                      aria-label="Share with the workspace"
                    />
                    {value.shared ? "Shared with the workspace" : "Only you"}
                  </label>
                </PropertyRow>
              </PropertyList>
            ) : null}
            <div className="mt-6 text-[13px] font-medium text-[var(--text-secondary)]">
              Instructions
            </div>
            <textarea
              ref={body}
              data-bare=""
              value={value.instructions}
              onChange={(e) => setValue({ ...value, instructions: e.target.value })}
              placeholder="What to do, step by step: what to look at, how to structure the result, the tone."
              aria-label="Instructions"
              maxLength={8000}
              rows={1}
              className={cn(bare, "mt-1 min-h-[200px] overflow-hidden text-[16px] leading-[1.6]")}
            />
          </div>
          <div className="flex items-center justify-end gap-2 px-5 pb-4 pt-2 sm:px-10">
            {error ? (
              <p role="alert" className="mr-auto text-[13px] text-[var(--danger-text)]">
                {error}
              </p>
            ) : null}
            <Button variant="subtle" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => void save()}
              loading={saving}
              disabled={!ready}
            >
              {value.id ? "Save" : "Create skill"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
