"use client";

import { stripLeakedToolCalls } from "@/ai/leaked-tools";
import { addSuggestions } from "@/ai/suggestions";
import { cn } from "@/lib/cn";
import { workspacePath } from "@/lib/paths";
import { useOptionalWorkspace } from "@/ui/app/providers";
import {
  AlertCircle,
  Check,
  ChevronRight,
  Copy,
  CornerDownRight,
  Database,
  FilePlus,
  FileText,
  Globe,
  Image as ImageIcon,
  PenLine,
  Pencil,
  RotateCcw,
  X,
} from "@/ui/icons";
import { Tooltip } from "@/ui/tooltip";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Fragment,
  type ReactNode,
  type RefObject,
  createContext,
  memo,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AiMark, AiMarkdown, AiThinking } from "..";
import { AgentAvatar } from "../agent-avatar";
import { NoisePlaceholder } from "../noise-placeholder";
import { AttachmentTile } from "./attachments";
import type { AgentInfo } from "./conversation-store";
import {
  type AgentPart,
  type AgentTurn,
  type CiteSource,
  type ToolStep,
  type UserTurn,
  turnText,
  webUrl,
} from "./parts";

/**
 * One turn of a conversation, drawn from its parts: streamed text, a compact timeline of what
 * the agent did, cards for what it made or proposed, and its sources. The same component shows
 * a reply as it arrives and as it was stored, so a reopened conversation looks the same.
 */

// ---------------------------------------------------------------------------------------------
// Arrivals

/**
 * Whether the conversation around has settled (ConversationView provides it). What is already
 * there when a conversation opens shows in place; what arrives after it (a message sent, the
 * reply's words, a step, a card) plays its entrance. Without a provider everything arrives.
 */
const ArrivalContext = createContext<RefObject<boolean> | null>(null);
export const ArrivalProvider = ArrivalContext.Provider;

/** `effect` for something mounting now, or nothing if it was there when the view opened. */
export function useArrival(effect: string): string | undefined {
  const settled = useContext(ArrivalContext);
  // Decided once, as it mounts, so an entrance never starts (or replays) later.
  const [arrives] = useState(() => !settled || settled.current);
  return arrives ? effect : undefined;
}

/** A box that plays `effect` if it arrives after the conversation settled. */
function Arrive({
  effect,
  className,
  children,
  ...rest
}: { effect: string; className?: string; children: ReactNode } & Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "className" | "children"
>) {
  return (
    <div className={cn(useArrival(effect), className)} {...rest}>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// The person's message

export const UserMessage = memo(function UserMessage({
  turn,
  onEdit,
}: {
  turn: UserTurn;
  /** The last message only, while nothing is being written: send it again with new words. */
  onEdit?: (text: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const rise = useArrival("ai-rise");
  const chips: ReactNode[] = [];
  if (turn.skill)
    chips.push(
      <ContextChip key="skill" icon={<AiMark size={12} tone="current" />}>
        {turn.skill.name}
      </ContextChip>,
    );
  if (turn.page)
    chips.push(
      <ContextChip key="page" icon={<FileText size={14} />}>
        {turn.page.title}
      </ContextChip>,
    );
  for (const m of turn.mentions ?? [])
    chips.push(
      <ContextChip key={`m:${m.id}`} icon={<FileText size={14} />}>
        {m.title}
      </ContextChip>,
    );
  return (
    <div className={cn("flex flex-col items-end gap-1.5", rise)}>
      {turn.attachments?.length ? (
        <div className="flex max-w-[90%] flex-wrap justify-end gap-1.5">
          {turn.attachments.map((file) => (
            <a
              key={file.fileId}
              href={`/api/files/${file.fileId}`}
              target="_blank"
              rel="noreferrer"
              className="rounded-[8px] outline-none focus-visible:shadow-[var(--shadow-focus)]"
            >
              <AttachmentTile file={file} />
            </a>
          ))}
        </div>
      ) : null}
      {chips.length || turn.mode === "research" ? (
        <div className="flex max-w-[90%] flex-wrap justify-end gap-1">
          {turn.mode === "research" ? (
            <ContextChip icon={<Globe size={14} />}>Research</ContextChip>
          ) : null}
          {chips}
        </div>
      ) : null}
      {turn.selection ? (
        <blockquote className="max-w-[85%] border-l-2 border-[var(--ai-border)] pl-2 text-[13px] leading-[19px] text-[var(--text-secondary)] line-clamp-3">
          {turn.selection}
        </blockquote>
      ) : null}
      {editing && onEdit ? (
        <EditMessage
          text={turn.text}
          onCancel={() => setEditing(false)}
          onSave={(text) => {
            setEditing(false);
            if (text !== turn.text.trim()) onEdit(text);
          }}
        />
      ) : (
        // The edit button hangs just outside the bubble, so the bubble keeps its width (and its
        // line breaks) when the button arrives at the end of a reply.
        <div className="group/user relative flex max-w-[85%] items-start">
          {onEdit ? (
            <Tooltip label="Edit" description="Change what you asked and get a new answer.">
              <button
                type="button"
                aria-label="Edit message"
                onClick={() => setEditing(true)}
                className="absolute right-full top-1 mr-1 flex h-7 w-7 after:absolute after:inset-y-0 after:left-full after:w-1 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] opacity-0 outline-none transition-[opacity,background-color,color] duration-[var(--dur-hover)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 focus-visible:shadow-[var(--shadow-focus)] group-hover/user:opacity-100 [@media(hover:none)]:opacity-100"
              >
                <Pencil size={14} />
              </button>
            </Tooltip>
          ) : null}
          <div className="min-w-0 whitespace-pre-wrap break-words rounded-[12px] bg-[var(--bg-hover)] px-3 py-2 text-[14px] leading-[21px] text-[var(--text-primary)]">
            {turn.text}
          </div>
        </div>
      )}
    </div>
  );
});

/** The last message, opened for editing in place: Enter sends it again, Escape leaves it. */
function EditMessage({
  text,
  onCancel,
  onSave,
}: {
  text: string;
  onCancel: () => void;
  onSave: (text: string) => void;
}) {
  const [value, setValue] = useState(text);
  const area = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [value]);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const save = () => {
    if (value.trim()) onSave(value.trim());
  };
  return (
    <div className="ai-rise w-full max-w-[92%] rounded-[12px] bg-[var(--bg-primary)] p-2 shadow-[inset_0_0_0_1px_var(--ai-border),var(--ai-ring)]">
      <textarea
        ref={area}
        data-bare=""
        value={value}
        rows={1}
        aria-label="Edit your message"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            save();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
        className="easel-scroll block w-full resize-none bg-transparent px-1 text-[14px] leading-[21px] text-[var(--text-primary)] outline-none"
      />
      <div className="mt-1.5 flex items-center justify-end gap-1">
        <button
          type="button"
          onClick={onCancel}
          className="easel-hover h-7 rounded-[6px] px-2.5 text-[13px] font-medium text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={save}
          disabled={!value.trim()}
          className="easel-press h-7 rounded-[6px] bg-[var(--ai-fill)] px-2.5 text-[13px] font-medium text-white outline-none hover:bg-[var(--ai-fill-hover)] focus-visible:shadow-[var(--shadow-focus)] disabled:opacity-50"
        >
          Send
        </button>
      </div>
    </div>
  );
}

export function ContextChip({
  icon,
  children,
  onRemove,
  removeLabel,
}: {
  icon?: ReactNode;
  children: ReactNode;
  onRemove?: () => void;
  removeLabel?: string;
}) {
  const pop = useArrival("ai-chip");
  return (
    <span
      className={cn(
        "inline-flex h-[22px] max-w-[220px] items-center gap-1 rounded-[4px] border border-[var(--border)] bg-[var(--bg-primary)] pl-1.5 pr-1.5 text-[12px] text-[var(--text-secondary)]",
        pop,
      )}
    >
      {icon ? <span className="flex shrink-0 text-[var(--text-tertiary)]">{icon}</span> : null}
      <span className="truncate">{children}</span>
      {onRemove ? (
        <button
          type="button"
          aria-label={removeLabel ?? "Remove"}
          onClick={onRemove}
          className="easel-tap-target -mr-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <X size={14} />
        </button>
      ) : null}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// Tool steps

const PAST: Record<string, string> = {
  Searching: "Searched",
  Reading: "Read",
  Looking: "Looked",
  Listing: "Listed",
  Querying: "Queried",
  Creating: "Created",
  Editing: "Edited",
  Renaming: "Renamed",
  Changing: "Changed",
  Moving: "Moved",
  Suggesting: "Suggested",
  Adding: "Added",
  Updating: "Updated",
  Notifying: "Notified",
  Using: "Used",
  Calling: "Called",
  Asking: "Asked",
  Sending: "Sent",
  Running: "Ran",
  Fetching: "Fetched",
  Checking: "Checked",
  Finding: "Found",
  Writing: "Wrote",
  Messaging: "Messaged",
};

/** "Searching for “x”" → "Searched for “x”"; tools that did not say keep their words. */
export function pastTense(label: string): string {
  const [first, ...rest] = label.split(" ");
  const past = first ? PAST[first] : undefined;
  return past ? [past, ...rest].join(" ") : label;
}

/** One line for a finished step: the detail usually says more than the label. */
function stepLine(step: ToolStep): string {
  if (step.state === "error") return `${step.label} · ${step.detail ?? "didn’t work"}`;
  if (!step.detail) return pastTense(step.label);
  // "Created “Plan”", "Added 3 rows": a detail that already reads as a sentence stands alone.
  if (/^[A-Z][a-z]+ed\b|^Read\b|^Sent\b|^Notified\b/.test(step.detail)) return step.detail;
  return `${pastTense(step.label)} · ${step.detail}`;
}

/**
 * A link to the conversation a step started (another agent asked to help): to follow it while
 * it works, and to reread it after. Nothing outside a workspace (no address to link to).
 */
function StepThread({ step }: { step: ToolStep }) {
  const workspace = useOptionalWorkspace();
  if (!step.threadId || !workspace) return null;
  return (
    <Link
      href={workspacePath(workspace.workspace.slug, `ai/chat/${step.threadId}`)}
      className="shrink-0 rounded-[4px] text-[var(--text-tertiary)] underline-offset-2 outline-none hover:text-[var(--text-primary)] hover:underline focus-visible:shadow-[var(--shadow-focus)]"
    >
      {step.state === "running" ? "Follow along" : "Open conversation"}
    </Link>
  );
}

function StepIcon({ state }: { state: ToolStep["state"] }) {
  const fade = useArrival("ai-fade");
  if (state === "running")
    return (
      <span className="flex h-4 w-4 items-center justify-center">
        <AiMark size={13} working tone="violet" />
      </span>
    );
  if (state === "error")
    return (
      <span
        className={cn("flex h-4 w-4 items-center justify-center text-[var(--text-tertiary)]", fade)}
      >
        <X size={14} />
      </span>
    );
  return (
    <span
      className={cn("flex h-4 w-4 items-center justify-center text-[var(--text-tertiary)]", fade)}
    >
      <Check size={14} />
    </span>
  );
}

const ToolSteps = memo(function ToolSteps({
  steps,
  live,
}: {
  steps: ToolStep[];
  live: boolean;
}) {
  // Unfolded while the agent works, so each step shows as it happens (following along
  // included); folded once it is done. Opening or closing it by hand wins either way.
  const [toggled, setToggled] = useState<boolean | null>(null);
  const rise = useArrival("ai-rise");
  const open = toggled ?? live;
  const setOpen = (fn: (open: boolean) => boolean) => setToggled(fn(open));
  const listId = useId();
  const running = steps.find((s) => s.state === "running");
  const done = steps.filter((s) => s.state !== "running");
  // One step needs no disclosure; several fold into a summary once they have finished.
  if (steps.length === 1 || (running && done.length === 0)) {
    const step = (running ?? steps[0]) as ToolStep;
    return (
      <div
        className={cn(
          "flex min-h-6 items-center gap-1.5 text-[13px] text-[var(--text-secondary)]",
          rise,
        )}
      >
        <StepIcon state={step.state} />
        {step.state === "running" ? (
          <span className="ai-shimmer truncate">{step.label}…</span>
        ) : (
          <span className="truncate">{stepLine(step)}</span>
        )}
        <StepThread step={step} />
      </div>
    );
  }
  const summary = running
    ? `${running.label}…`
    : `${steps.length} steps · ${stepLine(steps[steps.length - 1] as ToolStep)}`;
  return (
    <div className={cn("text-[13px] text-[var(--text-secondary)]", rise)}>
      <div className="flex min-w-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={listId}
          className="easel-hover -ml-1 flex min-h-6 min-w-0 max-w-full items-center gap-1.5 rounded-[4px] px-1 outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)]"
        >
          {running ? <StepIcon state="running" /> : <StepIcon state="done" />}
          <span className={cn("truncate", running && live && "ai-shimmer")}>{summary}</span>
          <ChevronRight
            size={14}
            data-open={open}
            className="easel-chevron shrink-0 text-[var(--text-tertiary)]"
          />
        </button>
        {running ? <StepThread step={running} /> : null}
      </div>
      {/* Always drawn and folded with the app's collapse motion, so opening it doesn't jump. */}
      <div
        id={listId}
        inert={!open}
        className={cn(
          "grid transition-[grid-template-rows] duration-(--dur-collapse) ease-(--ease-out) [&>*]:transition-opacity [&>*]:duration-(--dur-fade)",
          open ? "grid-rows-[1fr] [&>*]:opacity-100" : "grid-rows-[0fr] [&>*]:opacity-0",
        )}
      >
        <div className="min-h-0 overflow-clip [overflow-clip-margin:4px]">
          <ol className="mt-0.5 ml-[7px] flex flex-col gap-0.5 border-l border-[var(--border)] pl-3">
            {steps.map((step) => (
              <li key={step.id} className={cn("flex min-h-6 items-center gap-1.5", rise)}>
                <StepIcon state={step.state} />
                <span className="truncate">
                  {step.state === "running" ? `${step.label}…` : stepLine(step)}
                </span>
                <StepThread step={step} />
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
});

// ---------------------------------------------------------------------------------------------
// Cards

const ARTIFACT_WORDS = {
  page: "Page",
  database: "Database",
  row: "Row",
  image: "Image",
} as const;

function ArtifactCard({
  part,
  onOpen,
}: {
  part: Extract<AgentPart, { type: "artifact" }>;
  onOpen: (url: string) => void;
}) {
  const rise = useArrival("ai-rise");
  const edited = part.url?.includes("edited=1");
  const url = part.url?.replace(/[?&]edited=1/, "") ?? null;
  const Icon =
    part.kind === "database"
      ? Database
      : part.kind === "image"
        ? ImageIcon
        : edited
          ? PenLine
          : FilePlus;
  return (
    <button
      type="button"
      disabled={!url}
      onClick={() => url && onOpen(url)}
      className={cn(
        "easel-hover group flex w-full items-center gap-2.5 rounded-[8px] border border-[var(--border)] bg-[var(--bg-primary)] px-2.5 py-2 text-left outline-none hover:bg-[var(--bg-hover)] focus-visible:shadow-[var(--shadow-focus)] active:bg-[var(--bg-active)]",
        rise,
      )}
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-[var(--ai-bg)] text-[16px] text-[var(--ai-text)]">
        {part.icon ? (
          <span className="text-[var(--emoji-ink)]">{part.icon}</span>
        ) : (
          <Icon size={16} />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium text-[var(--text-primary)]">
          {part.title || "Untitled"}
        </span>
        <span className="block truncate text-[12px] text-[var(--text-secondary)]">
          {edited
            ? "Edited · the version before is in page history"
            : part.kind === "image"
              ? "Image added to the page"
              : `${ARTIFACT_WORDS[part.kind]} created`}
        </span>
      </span>
      <span className="shrink-0 text-[12px] text-[var(--text-tertiary)] opacity-0 transition-opacity group-hover:opacity-100 [@media(hover:none)]:opacity-100">
        Open
      </span>
    </button>
  );
}

function SuggestCard({
  part,
  title,
  source,
  onOpen,
}: {
  part: Extract<AgentPart, { type: "suggest" }>;
  title: string | null;
  source: string;
  onOpen: (url: string) => void;
}) {
  const n = part.edits.length;
  const rise = useArrival("ai-rise");
  return (
    <div
      className={cn(
        "flex items-center gap-2.5 rounded-[8px] border border-[var(--ai-border)] bg-[var(--ai-bg)] px-2.5 py-2",
        rise,
      )}
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-[var(--bg-primary)] text-[var(--ai-text)]">
        <PenLine size={16} />
      </span>
      <span className="min-w-0 flex-1 text-[14px] text-[var(--text-primary)]">
        <span className="block truncate font-medium">
          {n} suggested {n === 1 ? "edit" : "edits"}
          {title ? ` to “${title}”` : ""}
        </span>
        <span className="block truncate text-[12px] text-[var(--text-secondary)]">
          Nothing changes until you accept them
        </span>
      </span>
      <button
        type="button"
        onClick={() => {
          addSuggestions({
            id: part.id,
            pageId: part.pageId,
            source,
            edits: part.edits,
            createdAt: Date.now(),
          });
          onOpen(`/${part.pageId}`);
        }}
        className="easel-press h-7 shrink-0 rounded-[6px] bg-[var(--ai-fill)] px-2.5 text-[13px] font-medium text-white outline-none hover:bg-[var(--ai-fill-hover)] focus-visible:shadow-[var(--shadow-focus)]"
      >
        Review
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Sources

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/** Citation numbers used in the text, in the order they first appear. */
function usedCites(text: string): number[] {
  const seen: number[] = [];
  for (const match of text.matchAll(/\[(\d{1,3})\](?!\()/g)) {
    const n = Number(match[1]);
    if (!seen.includes(n)) seen.push(n);
  }
  return seen;
}

export function Sources({
  cites,
  text,
  onOpen,
}: {
  cites: CiteSource[];
  text: string;
  onOpen: (url: string, external: boolean) => void;
}) {
  const rise = useArrival("ai-rise");
  const used = usedCites(text);
  const list = used.map((n) => cites.find((c) => c.n === n)).filter(Boolean) as CiteSource[];
  // Web sources the model linked without numbering still count as sources.
  for (const c of cites) if (c.url && !list.includes(c) && text.includes(c.url)) list.push(c);
  if (!list.length) return null;
  return (
    <div className={cn("flex flex-wrap gap-1", rise)} aria-label="Sources">
      {list.map((c) => {
        // Stored conversations predate the check in `foldEvent`, so links are checked here too.
        const web = webUrl(c.url);
        const external = !!web;
        const href = web ?? (c.pageId ? `/${c.pageId}` : null);
        return (
          <Tooltip
            key={c.n}
            label={c.title}
            description={external ? hostOf(web!) : "Page in this workspace"}
          >
            <a
              href={href ?? "#"}
              onClick={(e) => {
                if (!href) return;
                if (!external && !e.metaKey && !e.ctrlKey) {
                  e.preventDefault();
                  onOpen(href, false);
                }
              }}
              {...(external ? { target: "_blank", rel: "noreferrer noopener" } : {})}
              className="easel-hover inline-flex h-6 max-w-[220px] items-center gap-1 rounded-[4px] bg-[var(--bg-hover)] pl-1 pr-1.5 text-[12px] text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]"
            >
              <span className="flex h-4 min-w-4 items-center justify-center rounded-[4px] bg-[var(--bg-primary)] px-0.5 text-[10px] font-semibold tabular-nums text-[var(--ai-text)]">
                {c.n}
              </span>
              {c.icon ? (
                <span className="text-[var(--emoji-ink)]">{c.icon}</span>
              ) : external ? (
                <Globe size={14} className="shrink-0" />
              ) : (
                <FileText size={14} className="shrink-0" />
              )}
              <span className="truncate">{external ? hostOf(c.url!) : c.title}</span>
            </a>
          </Tooltip>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// The agent's turn

/** An answer without its numbered source markers, for copying or putting in a page. */
const withoutCites = (text: string) => text.replace(/\s?\[\d{1,3}\](?!\()/g, "");

const FINISH_NOTES: Partial<Record<NonNullable<AgentTurn["finish"]>, string>> = {
  cancelled: "Stopped",
  steps: "Stopped at the step limit. Ask it to carry on if there is more to do.",
  budget: "Stopped: the AI budget ran out.",
  length: "The answer hit its length limit. Ask it to continue.",
};

export const AgentMessage = memo(function AgentMessage({
  turn,
  streaming,
  last,
  agent,
  onRetry,
  onSaveAsPage,
  onSaveAsSkill,
  onAddToPage,
  onNavigate,
}: {
  turn: AgentTurn;
  streaming: boolean;
  last: boolean;
  agent: AgentInfo | null;
  onRetry?: () => void;
  onSaveAsPage?: () => void;
  onSaveAsSkill?: () => void;
  /** The page open beside the conversation can take this answer at its end. */
  onAddToPage?: (markdown: string) => void;
  onNavigate: (url: string) => void;
}) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  // Tool calls a model wrote out as text (saved before they were caught) are never shown.
  const text = useMemo(
    () => (streaming ? turnText(turn) : stripLeakedToolCalls(turnText(turn))),
    [turn, streaming],
  );
  const citeOf = useCallback(
    (n: number) => {
      const c = turn.cites.find((s) => s.n === n);
      if (!c) return null;
      return { title: c.title, href: c.url ?? (c.pageId ? `/${c.pageId}` : undefined) };
    },
    [turn.cites],
  );
  const openCite = useCallback(
    (n: number) => {
      const c = turn.cites.find((s) => s.n === n);
      const url = webUrl(c?.url);
      if (url) window.open(url, "_blank", "noopener,noreferrer");
      else if (c?.pageId) onNavigate(`/${c.pageId}`);
    },
    [turn.cites, onNavigate],
  );
  const open = useCallback((url: string) => onNavigate(url), [onNavigate]);
  const titleOf = (pageId: string) => turn.cites.find((c) => c.pageId === pageId)?.title ?? null;

  const lastText = turn.parts.reduce((at, p, i) => (p.type === "text" ? i : at), -1);
  const toolsRunning = turn.parts.some(
    (p) => p.type === "tools" && p.steps.some((s) => s.state === "running"),
  );
  const empty = !turn.parts.length;
  const errored = turn.parts.some((p) => p.type === "error");
  const note = !streaming && turn.finish ? FINISH_NOTES[turn.finish] : undefined;

  return (
    <div className="group/turn flex flex-col gap-2" aria-busy={streaming || undefined}>
      {agent ? (
        <div className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-secondary)]">
          <AgentAvatar icon={agent.icon} seed={agent.id} size={20} />
          {agent.name}
        </div>
      ) : null}
      {empty && streaming ? (
        <AiThinking label="Thinking" className="text-[var(--text-secondary)]" />
      ) : null}
      {turn.parts.map((part, index) => {
        switch (part.type) {
          case "text": {
            const shown = streaming ? part.text : stripLeakedToolCalls(part.text);
            return shown.trim() ? (
              <Arrive key={index} effect="ai-ink">
                <AiMarkdown
                  text={shown}
                  streaming={streaming && index === lastText && index === turn.parts.length - 1}
                  onCite={citeOf}
                  onCiteClick={openCite}
                />
              </Arrive>
            ) : null;
          }
          case "thoughts":
            return part.text.trim() ? (
              <div key={index} className="ai-thoughts">
                <AiMarkdown text={stripLeakedToolCalls(part.text)} />
              </div>
            ) : null;
          case "tools":
            return (
              <Fragment key={index}>
                <ToolSteps steps={part.steps} live={streaming} />
                {streaming
                  ? part.steps
                      .filter((step) => step.state === "running" && step.name === "generate_image")
                      .map((step) => (
                        // The picture an agent is making, where it will show, as on a page.
                        <Arrive key={step.id} effect="ai-rise" className="mt-1 max-w-[420px]">
                          <NoisePlaceholder seed={`${step.label}@${step.id}`} ratio={16 / 9}>
                            <AiThinking label={step.label} />
                          </NoisePlaceholder>
                        </Arrive>
                      ))
                  : null}
              </Fragment>
            );
          case "artifact":
            return <ArtifactCard key={`${part.id}`} part={part} onOpen={open} />;
          case "suggest":
            return (
              <SuggestCard
                key={part.id}
                part={part}
                title={titleOf(part.pageId)}
                source={agent?.name ?? "Easel Agent"}
                onOpen={open}
              />
            );
          case "error":
            return (
              <Arrive
                key={index}
                effect="ai-rise"
                role="alert"
                className="flex items-start gap-2 rounded-[8px] bg-[var(--bg-hover)] px-3 py-2 text-[14px] leading-[20px] text-[var(--text-primary)]"
              >
                <AlertCircle size={16} className="mt-0.5 shrink-0 text-[var(--text-tertiary)]" />
                <span className="min-w-0 flex-1">{part.message}</span>
                {last && onRetry ? (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="easel-hover -my-0.5 h-6 shrink-0 rounded-[4px] px-1.5 text-[13px] font-medium text-[var(--text-primary)] underline-offset-2 outline-none hover:bg-[var(--bg-active)] focus-visible:shadow-[var(--shadow-focus)]"
                  >
                    Try again
                  </button>
                ) : null}
              </Arrive>
            );
          default:
            return null;
        }
      })}
      {streaming && !empty && !toolsRunning && turn.parts.at(-1)?.type !== "text" ? (
        <AiThinking label="Working" className="text-[13px] text-[var(--text-secondary)]" />
      ) : null}
      {!streaming ? (
        <Sources cites={turn.cites} text={text} onOpen={(url) => router.push(url)} />
      ) : null}
      {note ? (
        <Arrive effect="ai-fade" className="text-[12px] text-[var(--text-tertiary)]">
          {note}
        </Arrive>
      ) : null}
      {!streaming && text && !errored ? (
        <Arrive
          effect="ai-fade"
          className={cn(
            "-ml-1 flex items-center gap-0.5 text-[var(--text-tertiary)] transition-opacity",
            last
              ? "opacity-100"
              : "opacity-0 group-hover/turn:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100",
          )}
        >
          <Tooltip label={copied ? "Copied" : "Copy"}>
            <button
              type="button"
              aria-label="Copy answer"
              className="easel-hover flex h-7 w-7 items-center justify-center rounded-[6px] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] focus-visible:shadow-[var(--shadow-focus)]"
              onClick={() => {
                void navigator.clipboard?.writeText(withoutCites(text));
                setCopied(true);
                setTimeout(() => setCopied(false), 1400);
              }}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
          </Tooltip>
          {last && onRetry ? (
            <Tooltip label="Regenerate">
              <button
                type="button"
                aria-label="Regenerate answer"
                onClick={onRetry}
                className="easel-hover flex h-7 w-7 items-center justify-center rounded-[6px] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] focus-visible:shadow-[var(--shadow-focus)]"
              >
                <RotateCcw size={14} />
              </button>
            </Tooltip>
          ) : null}
          {onAddToPage ? (
            <Tooltip label="Add to page" description="Put this answer at the end of the page.">
              <button
                type="button"
                onClick={() => onAddToPage(withoutCites(text))}
                className="easel-hover flex h-7 items-center gap-1 rounded-[6px] px-1.5 text-[12px] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] focus-visible:shadow-[var(--shadow-focus)]"
              >
                <CornerDownRight size={14} />
                Add to page
              </button>
            </Tooltip>
          ) : null}
          {onSaveAsPage && text.length > 400 ? (
            <button
              type="button"
              onClick={onSaveAsPage}
              className="easel-hover flex h-7 items-center gap-1 rounded-[6px] px-1.5 text-[12px] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] focus-visible:shadow-[var(--shadow-focus)]"
            >
              <FilePlus size={14} />
              Save as page
            </button>
          ) : null}
          {last && onSaveAsSkill ? (
            <Tooltip
              label="Save as skill"
              description="Turn what you asked for here into something it can do on command."
            >
              <button
                type="button"
                onClick={onSaveAsSkill}
                className="easel-hover flex h-7 items-center gap-1 rounded-[6px] px-1.5 text-[12px] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] focus-visible:shadow-[var(--shadow-focus)]"
              >
                <AiMark size={13} tone="current" />
                Save as skill
              </button>
            </Tooltip>
          ) : null}
        </Arrive>
      ) : null}
    </div>
  );
});
