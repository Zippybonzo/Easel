"use client";

import { useAi } from "@/ai/context";
import { AI_EFFORTS, AI_EFFORT_LABELS, type AiEffort } from "@/ai/types";
import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { AtSign, FileText, Gauge, Globe, Paperclip, Quote } from "@/ui/icons";
import {
  Menu,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@/ui/menu";
import { PageIcon, type PageIconValue } from "@/ui/page-icon";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import {
  type KeyboardEvent,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AiMark, AiPromptBox, type AiPromptBoxHandle, ModelPicker } from "..";
import { useWorkspace } from "../../app/providers";
import { AttachmentTile, useChatAttachments } from "./attachments";
import {
  DRAFT_RESTORED,
  type SendInput,
  lastPrompt,
  rememberEffort,
  rememberModel,
  rememberPrompt,
  rememberedEffort,
  rememberedModel,
} from "./conversation-store";
import { clearDraft, isNewDraftKey, loadDraft, saveDraft } from "./drafts";
import { ContextChip } from "./turn-view";

/**
 * The prompt under a conversation: the one `AiPromptBox`, with what the agent should look at
 * as chips ("This page", a selection, pages mentioned with @, a skill picked with /), the model
 * picker and the Ask / Research switch. Up arrow in an empty box brings back the last prompt.
 */

export type SkillLite = { id: string; name: string; description: string; icon: string | null };

type PageHit = { id: string; title: string; icon: PageIconValue; kind: "page" | "database" };

let skillsCache: { at: number; value: Promise<SkillLite[]> } | null = null;
export const forgetSkills = () => {
  skillsCache = null;
};
function loadSkills(): Promise<SkillLite[]> {
  if (skillsCache && Date.now() - skillsCache.at < 60_000) return skillsCache.value;
  const value = apiGet<{ skills: SkillLite[] }>("/api/ai/skills")
    .then((r) => r.skills)
    .catch(() => []);
  skillsCache = { at: Date.now(), value };
  return value;
}

const parseIcon = (raw: unknown): PageIconValue => {
  if (!raw) return null;
  if (typeof raw === "object") return raw as PageIconValue;
  try {
    return JSON.parse(String(raw));
  } catch {
    return null;
  }
};

async function findPages(query: string): Promise<PageHit[]> {
  if (!query.trim()) {
    const recent = await apiGet<
      { id: string; title: string; icon_json: string | null; kind?: string }[]
    >("/api/pages/recent").catch(() => []);
    return recent.slice(0, 6).map((r) => ({
      id: r.id,
      title: r.title || "Untitled",
      icon: parseIcon(r.icon_json),
      kind: r.kind === "database" ? "database" : "page",
    }));
  }
  const res = await apiGet<{
    hits: { pageId: string; title: string; icon: unknown; kind: string }[];
  }>(`/api/search?q=${encodeURIComponent(query)}&limit=6&titleOnly=1`).catch(() => ({ hits: [] }));
  return res.hits.map((h) => ({
    id: h.pageId,
    title: h.title || "Untitled",
    icon: parseIcon(h.icon),
    kind: h.kind === "database" ? "database" : "page",
  }));
}

export type ComposerHandle = {
  focus: () => void;
  /**
   * Fills the box (a starter, `openAgent({prompt})`), optionally sending at once. Pages it
   * names go in as @mentions, so the message reads as words and a chip, never an id.
   */
  fill: (
    prompt: string,
    options?: {
      send?: boolean;
      mode?: "ask" | "research";
      mentions?: { id: string; title: string }[];
    },
  ) => void;
  setSelection: (text: string | null) => void;
  setSkill: (skill: SkillLite | null) => void;
};

export const Composer = forwardRef<
  ComposerHandle,
  {
    onSend: (input: SendInput) => void;
    onStop: () => void;
    working: boolean;
    /** The page that is open, offered as context until removed. */
    page?: { id: string; title: string } | null;
    /** Talking to a custom agent: it has its own model, and no research mode. */
    agentName?: string | null;
    placeholder?: string;
    autoFocus?: boolean;
    minRows?: number;
    flat?: boolean;
    disabled?: boolean;
    /** Why sending is held, shown as the placeholder (“You’re offline”). */
    disabledReason?: string;
    /** What is typed here is kept under this key, per conversation (see `draftKey`). */
    draftKey?: string;
    onEscape?: () => void;
    className?: string;
  }
>(function Composer(
  {
    onSend,
    onStop,
    working,
    page,
    agentName,
    placeholder,
    autoFocus,
    minRows,
    flat,
    disabled,
    disabledReason,
    draftKey,
    onEscape,
    className,
  },
  ref,
) {
  const ai = useAi();
  const { workspace } = useWorkspace();
  const box = useRef<AiPromptBoxHandle>(null);
  const [value, setValue] = useState("");
  const { toast } = useToast();
  const attach = useChatAttachments(
    useCallback((message: string) => toast(message, { tone: "error" }), [toast]),
  );
  const fileInput = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"ask" | "research">("ask");
  const [model, setModel] = useState<string | null>(null);
  // Null follows the workspace's default; a pick is remembered per workspace.
  const [effort, setEffort] = useState<AiEffort | null>(null);
  const [pageOn, setPageOn] = useState(true);
  const [selection, setSelection] = useState<string | null>(null);
  const [skill, setSkill] = useState<SkillLite | null>(null);
  const [mentions, setMentions] = useState<{ id: string; title: string }[]>([]);
  const pendingSend = useRef<{ mode?: "ask" | "research" } | null>(null);

  // ---- drafts: what is typed and not sent waits for the conversation it belongs to
  const valueRef = useRef(value);
  valueRef.current = value;
  const loadedKey = useRef<string | undefined>(undefined);
  const skipSave = useRef(false);
  useLayoutEffect(() => {
    const previous = loadedKey.current;
    loadedKey.current = draftKey;
    skipSave.current = true;
    if (!draftKey) return;
    if (
      previous &&
      previous !== draftKey &&
      isNewDraftKey(previous) &&
      !isNewDraftKey(draftKey) &&
      valueRef.current.trim()
    ) {
      // A new chat just became a thread while the person was typing the next message.
      saveDraft(draftKey, valueRef.current);
      clearDraft(previous);
      return;
    }
    setValue(loadDraft(draftKey));
  }, [draftKey]);
  useEffect(() => {
    if (skipSave.current) {
      skipSave.current = false;
      return;
    }
    if (draftKey) saveDraft(draftKey, value);
  }, [draftKey, value]);
  // Words that could not be sent (the reply moved on, the connection failed) come back here.
  useEffect(() => {
    if (!draftKey) return;
    const onRestored = (event: Event) => {
      if ((event as CustomEvent<string>).detail === draftKey) {
        setValue(loadDraft(draftKey));
        requestAnimationFrame(() => box.current?.focusEnd());
      }
    };
    window.addEventListener(DRAFT_RESTORED, onRestored);
    return () => window.removeEventListener(DRAFT_RESTORED, onRestored);
  }, [draftKey]);

  // The remembered model, if the workspace still offers it.
  useEffect(() => {
    const saved = rememberedModel(workspace.id);
    setModel(ai.models.agent.some((m) => m.id === saved) ? saved : ai.models.defaultAgent);
  }, [workspace.id, ai.models.agent, ai.models.defaultAgent]);

  useEffect(() => setEffort(rememberedEffort(workspace.id)), [workspace.id]);

  // A different page offers itself again.
  useEffect(() => setPageOn(true), [page?.id]);

  // ---- / and @ menus
  const [menu, setMenu] = useState<null | { kind: "skill" | "page"; query: string; start: number }>(
    null,
  );
  const [skills, setSkills] = useState<SkillLite[]>([]);
  const [pages, setPages] = useState<PageHit[]>([]);
  const [active, setActive] = useState(0);

  const detectMenu = useCallback((text: string) => {
    const caret = box.current?.element?.selectionStart ?? text.length;
    const before = text.slice(0, caret);
    const slash = /^\/([^\s/]*)$/.exec(before);
    if (slash) return setMenu({ kind: "skill", query: slash[1] ?? "", start: 0 });
    const at = /(^|\s)@([^\s@]{0,40})$/.exec(before);
    if (at)
      return setMenu({ kind: "page", query: at[2] ?? "", start: caret - (at[2]?.length ?? 0) - 1 });
    setMenu(null);
  }, []);

  useEffect(() => {
    if (menu?.kind !== "skill") return;
    let live = true;
    void loadSkills().then((list) => live && setSkills(list));
    return () => {
      live = false;
    };
  }, [menu?.kind]);

  useEffect(() => {
    if (menu?.kind !== "page") return;
    let live = true;
    const timer = setTimeout(
      () => void findPages(menu.query).then((hits) => live && setPages(hits)),
      menu.query ? 120 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [menu?.kind, menu?.query]);

  const skillRows = useMemo(() => {
    const q = menu?.query.toLowerCase() ?? "";
    return skills.filter((s) => s.name.toLowerCase().includes(q)).slice(0, 8);
  }, [skills, menu?.query]);
  const rows = menu?.kind === "skill" ? skillRows.length : menu?.kind === "page" ? pages.length : 0;
  useEffect(() => setActive(0), [menu?.kind, menu?.query]);

  const pick = (index: number) => {
    if (!menu) return;
    if (menu.kind === "skill") {
      const chosen = skillRows[index];
      if (!chosen) return;
      setSkill(chosen);
      setValue("");
    } else {
      const chosen = pages[index];
      if (!chosen) return;
      setMentions((list) =>
        list.some((m) => m.id === chosen.id)
          ? list
          : [...list, { id: chosen.id, title: chosen.title }],
      );
      const caret = box.current?.element?.selectionStart ?? value.length;
      setValue(`${value.slice(0, menu.start)}${value.slice(caret)}`.replace(/\s{2,}$/, " "));
    }
    setMenu(null);
    requestAnimationFrame(() => box.current?.focusEnd());
  };

  const submit = (text: string, override?: { mode?: "ask" | "research" }) => {
    if (attach.uploading) {
      toast("Still uploading. It sends once the files are in.");
      return;
    }
    const files = attach.ready;
    const prompt =
      text.trim() ||
      (skill ? `Use the “${skill.name}” skill.` : "") ||
      (files.length ? `Have a look at ${files.length === 1 ? "this file" : "these files"}.` : "");
    if (!prompt || disabled) return;
    rememberPrompt(prompt);
    onSend({
      prompt,
      model,
      mode: override?.mode ?? mode,
      effort,
      page: page && pageOn ? page : null,
      selection,
      skill: skill ? { id: skill.id, name: skill.name } : null,
      mentions,
      ...(files.length ? { attachments: files } : {}),
    });
    attach.clear();
    setValue("");
    setSelection(null);
    setSkill(null);
    setMentions([]);
    setMenu(null);
  };

  useImperativeHandle(ref, () => ({
    focus: () => box.current?.focusEnd(),
    fill: (prompt, options) => {
      setValue(prompt);
      if (options?.mode) setMode(options.mode);
      if (options?.mentions) setMentions(options.mentions);
      if (options?.send) pendingSend.current = { mode: options.mode };
      requestAnimationFrame(() => box.current?.focusEnd());
    },
    setSelection,
    setSkill,
  }));

  // `fill(..., {send:true})` sends once the new value has rendered.
  useEffect(() => {
    if (!pendingSend.current || !value) return;
    const options = pendingSend.current;
    pendingSend.current = null;
    submit(value, options);
  });

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (menu && rows) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setActive((i) => (i + (event.key === "ArrowDown" ? 1 : rows - 1)) % rows);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        pick(active);
        return;
      }
    }
    if (menu && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setMenu(null);
      return;
    }
    if (event.key === "ArrowUp" && !value) {
      const previous = lastPrompt();
      if (previous) {
        event.preventDefault();
        setValue(previous);
        requestAnimationFrame(() => box.current?.focusEnd());
      }
    }
    if (event.key === "Backspace" && !value) {
      if (skill) setSkill(null);
      else if (mentions.length) setMentions((list) => list.slice(0, -1));
    }
  };

  const showPage = page && pageOn;
  const header =
    showPage || selection || skill || mentions.length || attach.files.length ? (
      <>
        {attach.files.length ? (
          <div className="flex w-full flex-wrap gap-1.5 pb-0.5">
            {attach.files.map((file) => (
              <AttachmentTile
                key={file.key}
                file={file}
                pending={file.uploading}
                onRemove={() => attach.remove(file.key)}
              />
            ))}
          </div>
        ) : null}
        {skill ? (
          <ContextChip
            icon={<AiMark size={12} tone="violet" />}
            onRemove={() => setSkill(null)}
            removeLabel="Remove skill"
          >
            {skill.name}
          </ContextChip>
        ) : null}
        {showPage ? (
          <ContextChip
            icon={<FileText size={14} />}
            onRemove={() => setPageOn(false)}
            removeLabel="Don’t use this page"
          >
            {page.title || "This page"}
          </ContextChip>
        ) : null}
        {selection ? (
          <ContextChip
            icon={<Quote size={14} />}
            onRemove={() => setSelection(null)}
            removeLabel="Remove selection"
          >
            {selection.length > 40 ? `${selection.slice(0, 38)}…` : selection}
          </ContextChip>
        ) : null}
        {mentions.map((m) => (
          <ContextChip
            key={m.id}
            icon={<AtSign size={14} />}
            onRemove={() => setMentions((list) => list.filter((x) => x.id !== m.id))}
            removeLabel={`Remove ${m.title}`}
          >
            {m.title}
          </ContextChip>
        ))}
      </>
    ) : null;

  // Only worth offering when the model can reason. A custom agent's model is chosen on the
  // server, so it always gets the control.
  const reasons = agentName
    ? true
    : (ai.models.agent.find((m) => m.id === model)?.reasoning ?? true);
  // A gauge with nothing beside it while the workspace default applies: the footer stays one
  // short line in a narrow panel, and a choice made here shows as a word ("High").
  const effortPicker = reasons ? (
    <Menu>
      <Tooltip
        label="Thinking effort"
        description={`Higher thinks longer before answering. ${
          effort ? `Now ${AI_EFFORT_LABELS[effort].label}` : "Now the workspace default"
        } (${AI_EFFORT_LABELS[effort ?? ai.models.effort].label}).`}
        side="top"
      >
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label={`Thinking effort: ${
              effort ? AI_EFFORT_LABELS[effort].label : "workspace default"
            }`}
            className={cn(
              "easel-hover flex h-7 items-center gap-1 rounded-[6px] px-1.5 text-[12px] font-medium outline-none focus-visible:shadow-[var(--shadow-focus)] data-[state=open]:bg-[var(--bg-hover)]",
              effort
                ? "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                : "text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]",
            )}
          >
            <Gauge size={14} />
            {effort ? <span>{AI_EFFORT_LABELS[effort].label}</span> : null}
          </button>
        </MenuTrigger>
      </Tooltip>
      <MenuContent side="top" align="start" className="w-[248px]">
        <MenuLabel>Thinking effort</MenuLabel>
        <MenuRadioGroup
          value={effort ?? "default"}
          onValueChange={(v) => {
            const next = v === "default" ? null : (v as AiEffort);
            setEffort(next);
            rememberEffort(workspace.id, next);
            requestAnimationFrame(() => box.current?.focus());
          }}
        >
          <MenuRadioItem
            value="default"
            description={`Workspace default: ${AI_EFFORT_LABELS[ai.models.effort].label}`}
          >
            Default
          </MenuRadioItem>
          {AI_EFFORTS.map((e) => (
            <MenuRadioItem key={e} value={e} description={AI_EFFORT_LABELS[e].hint}>
              {AI_EFFORT_LABELS[e].label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  ) : null;

  const footer = (
    <>
      {agentName ? (
        <span className="px-1.5 text-[12px] text-[var(--text-tertiary)]">{agentName}</span>
      ) : (
        <>
          {ai.models.agent.length > 1 ? (
            <ModelPicker
              models={ai.models.agent}
              value={model}
              onChange={(id) => {
                setModel(id);
                rememberModel(workspace.id, id);
              }}
              side="top"
            />
          ) : null}
          {ai.can("research") ? (
            <Tooltip
              label={mode === "research" ? "Research mode is on" : "Research mode"}
              description="Longer, multi-step reports with sources."
              side="top"
            >
              <button
                type="button"
                aria-pressed={mode === "research"}
                onClick={() => setMode((m) => (m === "research" ? "ask" : "research"))}
                className={cn(
                  "easel-hover flex h-7 items-center gap-1 rounded-[6px] px-1.5 text-[12px] font-medium outline-none focus-visible:shadow-[var(--shadow-focus)]",
                  mode === "research"
                    ? "bg-[var(--ai-bg-strong)] text-[var(--ai-text)]"
                    : "text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]",
                )}
              >
                <Globe size={14} />
                {/* Just the globe on a phone; the tooltip and pressed state still say what it is. */}
                <span className="max-sm:sr-only">Research</span>
              </button>
            </Tooltip>
          ) : null}
        </>
      )}
      {effortPicker}
      <Tooltip label="Attach files" description="Or paste or drop them here" side="top">
        <button
          type="button"
          aria-label="Attach files"
          onClick={() => fileInput.current?.click()}
          className="easel-hover flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] focus-visible:shadow-[var(--shadow-focus)]"
        >
          <Paperclip size={14} />
        </button>
      </Tooltip>
      <Tooltip label="Mention a page" description="Or type @" side="top">
        <button
          type="button"
          aria-label="Mention a page"
          onClick={() => {
            const next = `${value}${value && !value.endsWith(" ") ? " " : ""}@`;
            setValue(next);
            requestAnimationFrame(() => {
              box.current?.focusEnd();
              detectMenu(next);
            });
          }}
          className="easel-hover flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] focus-visible:shadow-[var(--shadow-focus)]"
        >
          <AtSign size={14} />
        </button>
      </Tooltip>
    </>
  );

  return (
    <div
      className={cn("relative", className)}
      onPaste={(event) => {
        const pasted = [...event.clipboardData.files];
        if (!pasted.length) return;
        event.preventDefault();
        attach.add(pasted);
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        attach.add(event.dataTransfer.files);
        box.current?.focusEnd();
      }}
    >
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          if (event.target.files?.length) attach.add(event.target.files);
          event.target.value = "";
          box.current?.focusEnd();
        }}
      />
      {menu && (menu.kind === "skill" || rows) ? (
        <div
          role="listbox"
          aria-label={menu.kind === "skill" ? "Skills" : "Pages"}
          className="easel-popper absolute inset-x-0 bottom-[calc(100%+6px)] z-20 max-h-[280px] overflow-y-auto rounded-[8px] bg-[var(--bg-primary)] p-1 easel-scroll"
          style={{ boxShadow: "var(--shadow-popover)" }}
          data-state="open"
          data-side="top"
        >
          <div className="px-2 pb-1 pt-1.5 text-[12px] font-medium text-[var(--text-tertiary)]">
            {menu.kind === "skill" ? "Skills" : menu.query ? "Pages" : "Recent pages"}
          </div>
          {menu.kind === "skill" && !skillRows.length ? (
            <p className="px-2 pb-2 text-[13px] text-[var(--text-secondary)]">
              {skills.length
                ? "No skill by that name."
                : "No skills yet. Make one on the Skills tab of Easel Agent."}
            </p>
          ) : null}
          {(menu.kind === "skill" ? skillRows : pages).map((row, index) => (
            <button
              key={row.id}
              type="button"
              role="option"
              aria-selected={index === active}
              data-highlighted={index === active || undefined}
              onMouseEnter={() => setActive(index)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(index)}
              className={cn(
                "easel-row-hover flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[14px] outline-none",
                index === active && "bg-[var(--bg-hover)]",
              )}
            >
              {"description" in row ? (
                <>
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[15px] text-[var(--emoji-ink)]">
                    {row.icon || <AiMark size={14} tone="violet" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[var(--text-primary)]">{row.name}</span>
                    {row.description ? (
                      <span className="block truncate text-[12px] text-[var(--text-secondary)]">
                        {row.description}
                      </span>
                    ) : null}
                  </span>
                </>
              ) : (
                <>
                  <PageIcon icon={row.icon} kind={row.kind} size={16} />
                  <span className="truncate text-[var(--text-primary)]">{row.title}</span>
                </>
              )}
            </button>
          ))}
        </div>
      ) : null}
      <AiPromptBox
        ref={box}
        value={value}
        onChange={(next) => {
          setValue(next);
          detectMenu(next);
        }}
        onSubmit={(text) => submit(text)}
        onStop={onStop}
        onEscape={onEscape}
        onKeyDown={onKeyDown}
        working={working}
        sendWhileWorking
        sendDisabled={disabled}
        autoFocus={autoFocus}
        minRows={minRows}
        flat={flat}
        allowEmpty={!!skill || attach.ready.length > 0}
        header={header}
        footer={footer}
        placeholder={
          (disabled ? disabledReason : undefined) ??
          placeholder ??
          (agentName
            ? `Message ${agentName}…`
            : mode === "research"
              ? "What should Easel Agent research?"
              : page && pageOn
                ? // One line in the panel at its narrowest: a longer title is the chip's to show.
                  `Ask about ${
                    page.title.trim() && page.title.trim().length <= 24
                      ? `“${page.title.trim()}”`
                      : "this page"
                  }…`
                : "Ask, search or make anything…")
        }
        aria-label={agentName ? `Message ${agentName}` : "Ask Easel Agent"}
      />
    </div>
  );
});
