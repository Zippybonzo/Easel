"use client";

import { useAi } from "@/ai/context";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { EmptyState } from "@/ui/empty-state";
import { MoreHorizontal, Pencil, Play, Plus, Trash2, Users } from "@/ui/icons";
import { Input, Switch, Textarea } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/menu";
import { useToast } from "@/ui/toast";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AiMark } from "..";
import { forgetSkills } from "./composer";
import { runSkillInPanel } from "./panel-state";

/**
 * The Skills tab: the person's skills and the workspace's shared ones, starter templates, and
 * the editor (name, when to use it, instructions, icon, shared or not). "Save as skill" from a
 * conversation arrives here as `?fromThread=<id>` and opens the editor on a drafted skill.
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
    <li
      key={skill.id}
      className="group flex items-center gap-3 rounded-[10px] px-2 py-2 hover:bg-[var(--bg-hover)]"
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--ai-bg)] text-[16px] text-[var(--emoji-ink)]">
        {skill.icon || <AiMark size={16} tone="violet" />}
      </span>
      <button
        type="button"
        className="min-w-0 flex-1 text-left outline-none"
        onClick={() => (skill.canEdit ? setEditing({ ...skill }) : runSkillInPanel(skill))}
      >
        <span className="flex items-center gap-1.5 text-[14px] font-medium text-[var(--text-primary)]">
          <span className="truncate">{skill.name}</span>
          {skill.shared ? (
            <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-normal text-[var(--text-tertiary)]">
              <Users size={14} />
              Shared
            </span>
          ) : null}
        </span>
        {skill.description ? (
          <span className="block truncate text-[13px] text-[var(--text-secondary)]">
            {skill.description}
          </span>
        ) : null}
      </button>
      <Button
        size="sm"
        variant="subtle"
        onClick={() => runSkillInPanel(skill)}
        aria-label={`Use ${skill.name}`}
      >
        <Play size={14} />
        <span className="hidden sm:inline">Use</span>
      </Button>
      {skill.canEdit ? (
        <Menu>
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label={`More options for ${skill.name}`}
              className="easel-hover flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] hover:bg-[var(--bg-active)]"
            >
              <MoreHorizontal size={16} />
            </button>
          </MenuTrigger>
          <MenuContent align="end" className="w-[180px]">
            <MenuItem icon={<Pencil size={15} />} onSelect={() => setEditing({ ...skill })}>
              Edit
            </MenuItem>
            <MenuItem icon={<Trash2 size={15} />} destructive onSelect={() => void remove(skill)}>
              Delete
            </MenuItem>
          </MenuContent>
        </Menu>
      ) : null}
    </li>
  );

  return (
    <div className="mx-auto w-full max-w-[760px] px-4 pb-16 pt-8 sm:px-12">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[28px] font-bold leading-[1.2] tracking-[-0.01em]">Skills</h1>
          <p className="mt-1 max-w-[60ch] text-[14px] leading-[20px] text-[var(--text-secondary)]">
            Things you often ask Easel Agent to do, saved so it can do them on command. Type / in
            the prompt to use one.
          </p>
        </div>
        <Button variant="primary" size="md" onClick={() => setEditing({ ...BLANK })}>
          <Plus size={14} />
          New skill
        </Button>
      </header>

      {failed ? (
        <EmptyState
          compact
          title="Skills couldn’t be loaded"
          action={
            <Button variant="outline" size="sm" onClick={() => void load()}>
              Try again
            </Button>
          }
        />
      ) : !data ? (
        <div className="flex flex-col gap-2" aria-hidden>
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-12 animate-pulse rounded-[10px] bg-[var(--bg-hover)] opacity-60"
            />
          ))}
        </div>
      ) : (
        <>
          <section className="mb-8">
            <h2 className="mb-1 px-2 text-[12px] font-medium text-[var(--text-secondary)]">
              Your skills
            </h2>
            {mine.length ? (
              <ul className="flex flex-col">{mine.map(row)}</ul>
            ) : (
              <p className="px-2 py-3 text-[13px] text-[var(--text-secondary)]">
                None yet. Start from a template below, or save one from a conversation that went
                well.
              </p>
            )}
          </section>
          {shared.length ? (
            <section className="mb-8">
              <h2 className="mb-1 px-2 text-[12px] font-medium text-[var(--text-secondary)]">
                Shared with the workspace
              </h2>
              <ul className="flex flex-col">{shared.map(row)}</ul>
            </section>
          ) : null}
          <section>
            <h2 className="mb-2 px-2 text-[12px] font-medium text-[var(--text-secondary)]">
              Start from a template
            </h2>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {data.templates.map((t) => (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => setEditing({ ...t, shared: false })}
                  className="easel-hover flex items-start gap-2.5 rounded-[12px] border border-[var(--border)] p-3 text-left outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
                >
                  <span className="text-[18px] leading-[22px] text-[var(--emoji-ink)]">
                    {t.icon}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[14px] font-medium">{t.name}</span>
                    <span className="mt-0.5 block text-[13px] leading-[18px] text-[var(--text-secondary)] line-clamp-2">
                      {t.description}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        </>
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
    </div>
  );
}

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
  // A draft that arrives while the dialog is open fills it, unless the person already typed.
  useEffect(() => setValue((v) => (v.name || v.instructions ? v : draft)), [draft]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const body = {
        name: value.name.trim(),
        description: value.description.trim(),
        instructions: value.instructions.trim(),
        icon: value.icon?.trim() || null,
        shared: value.shared,
      };
      const { skill } = value.id
        ? await apiPatch<{ skill: Skill }>(`/api/ai/skills/${value.id}`, body)
        : await apiPost<{ skill: Skill }>("/api/ai/skills", body);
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
      <DialogContent maxWidth={560}>
        <DialogHeader
          title={value.id ? "Edit skill" : "New skill"}
          description="Easel Agent sees the name and when to use it every time, and reads the instructions when it uses the skill."
        />
        <DialogBody className="flex flex-col gap-3">
          {drafting ? (
            <p className="flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)]">
              <AiMark size={14} working />
              <span className="ai-shimmer">Drafting from your conversation…</span>
            </p>
          ) : null}
          <div className="flex gap-2">
            <label className="w-14 shrink-0">
              <span className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                Icon
              </span>
              <Input
                value={value.icon ?? ""}
                onChange={(e) => setValue({ ...value, icon: e.target.value.slice(0, 8) })}
                placeholder="✨"
                className="text-center"
                aria-label="Icon (an emoji)"
              />
            </label>
            <label className="min-w-0 flex-1">
              <span className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                Name
              </span>
              <Input
                value={value.name}
                onChange={(e) => setValue({ ...value, name: e.target.value })}
                placeholder="Weekly update"
                maxLength={80}
                autoFocus
              />
            </label>
          </div>
          <label>
            <span className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
              When to use it
            </span>
            <Input
              value={value.description}
              onChange={(e) => setValue({ ...value, description: e.target.value })}
              placeholder="Draft my team’s weekly update from what changed"
              maxLength={300}
            />
          </label>
          <label>
            <span className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
              Instructions
            </span>
            <Textarea
              value={value.instructions}
              onChange={(e) => setValue({ ...value, instructions: e.target.value })}
              placeholder="What to do, step by step: what to look at, how to structure the result, the tone."
              rows={8}
              maxLength={8000}
              className="min-h-[160px]"
            />
          </label>
          {canShare ? (
            <div className="flex items-center justify-between gap-4 rounded-[10px] bg-[var(--bg-hover)] px-3 py-2.5">
              <div className="min-w-0">
                <div className="text-[14px] font-medium">Share with the workspace</div>
                <div className="text-[12px] text-[var(--text-secondary)]">
                  Everyone here can use it. Only you can change it.
                </div>
              </div>
              <Switch
                checked={value.shared}
                onCheckedChange={(shared) => setValue({ ...value, shared })}
                aria-label="Share with the workspace"
              />
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="text-[13px] text-[var(--danger-text)]">
              {error}
            </p>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="subtle" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={saving} disabled={!ready}>
            {value.id ? "Save" : "Create skill"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
