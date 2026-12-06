"use client";

import { useAi } from "@/ai/context";
import { type OpenAgentRequest, onOpenAgent } from "@/ai/open";
import { cn } from "@/lib/cn";
import { apiGet } from "@/lib/fetcher";
import { matches } from "@/lib/keyboard";
import { usePresence } from "@/lib/motion";
import { workspacePath } from "@/lib/paths";
import { readStorage, writeStorage } from "@/lib/storage";
import { ArriveOnce } from "@/ui/arrive-once";
import {
  AlignLeft,
  Clock,
  FileText,
  History,
  ListChecks,
  Maximize2,
  MessageSquare,
  MoreHorizontal,
  PenLine,
  Plus,
  Search,
  X,
} from "@/ui/icons";
import {
  Menu,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Tooltip } from "@/ui/tooltip";
import { usePathname, useRouter } from "next/navigation";
import {
  type ReactNode,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useWorkspace } from "../../app/providers";
import { AgentAvatar, EaselAgentFace } from "../agent-avatar";
import { AgentPageButton } from "../agents/agent-page-card";
import { useVisibleViewport } from "../visible-viewport";
import type { ComposerHandle } from "./composer";
import {
  type AgentInfo,
  openThreadInPanel,
  panelChat,
  resetPanelChat,
  useAnyAgentWorking,
  useConversation,
  usePanelChat,
} from "./conversation-store";
import { ConversationView } from "./conversation-view";
import { AGENT_SHORTCUT, UnreadBadge } from "./entry";
import { firstNameOf, greeting, useLocalHour } from "./greeting";
import { useLauncherLift } from "./launcher-clearance";
import {
  AGENT_SKILL_EVENT,
  type SkillPick,
  registerAgentOpenGate,
  setAgentPanelOpen,
  toggleAgentPanel,
  useAgentPanelOpen,
  useAgentUnread,
} from "./panel-state";
import { ThreadList, relativeDay, useThreads } from "./thread-list";
import {
  AGENT_WINDOW_MODES,
  type AgentWindowMode,
  setAgentWindowMode,
  useAgentWindowMode,
} from "./window-mode";

/**
 * Easel Agent beside whatever is open: a right-hand panel on desktop, a full-height sheet on
 * phones. Opened from the top bar, the floating launcher, ⌘J / Ctrl+J, or `openAgent(...)`
 * from anywhere in the app. The conversation lives outside the panel, so closing it mid-reply
 * loses nothing.
 */

export { AGENT_SHORTCUT };

// ---------------------------------------------------------------------------------------------
// Width: dragged from the panel's left edge, remembered per browser, reset by a double-click.

const WIDTH_KEY = "easel:agent-panel-width";
const MIN_WIDTH = 320;
const MAX_WIDTH = 760;

/** The widest the panel may be: never more than ~55% of the window, so the page stays usable. */
const clampWidth = (width: number) =>
  Math.round(
    Math.max(
      MIN_WIDTH,
      Math.min(
        width,
        MAX_WIDTH,
        typeof window === "undefined" ? MAX_WIDTH : window.innerWidth * 0.55,
      ),
    ),
  );

function storedWidth(): number | null {
  const raw = Number(readStorage(WIDTH_KEY));
  return Number.isFinite(raw) && raw > 0 ? clampWidth(raw) : null;
}

/**
 * The panel's left edge. It sizes the element it sits in (the panel), found through its own
 * node: its ref is attached before its effects run, where the panel's is not yet.
 */
function ResizeHandle() {
  const [width, setWidth] = useState<number | null>(null);
  const widthRef = useRef<number | null>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const panel = useCallback(() => handleRef.current?.parentElement ?? null, []);

  const paint = useCallback(
    (next: number | null) => {
      const el = panel();
      const clamped = next === null ? null : clampWidth(next);
      widthRef.current = clamped;
      if (el) {
        if (clamped === null) el.style.removeProperty("--panel-width");
        else el.style.setProperty("--panel-width", `${clamped}px`);
      }
      return clamped;
    },
    [panel],
  );

  const commit = useCallback(
    (next: number | null) => {
      const clamped = paint(next);
      setWidth(clamped);
      writeStorage(WIDTH_KEY, clamped === null ? "" : String(clamped));
    },
    [paint],
  );

  // The remembered width, before the first paint the person sees.
  useLayoutEffect(() => {
    const saved = storedWidth();
    paint(saved);
    setWidth(saved);
  }, [paint]);

  // A window made narrower keeps the panel inside its share of it.
  useEffect(() => {
    const onResize = () => {
      if (widthRef.current !== null) paint(widthRef.current);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [paint]);

  const current = () => widthRef.current ?? panel()?.getBoundingClientRect().width ?? 380;

  const start = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const startX = event.clientX;
    const startWidth = current();
    handle.setPointerCapture(event.pointerId);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    panel()?.setAttribute("data-resizing", "");
    const move = (ev: PointerEvent) => {
      const next = paint(startWidth + (startX - ev.clientX));
      if (next !== null) handle.setAttribute("aria-valuenow", String(next));
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      panel()?.removeAttribute("data-resizing");
      commit(widthRef.current);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };

  return (
    <div
      ref={handleRef}
      onPointerDown={start}
      onDoubleClick={() => commit(null)}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") commit(current() + 16);
        else if (event.key === "ArrowRight") commit(current() - 16);
        else return;
        event.preventDefault();
      }}
      className="group absolute inset-y-0 left-0 z-10 w-2 cursor-col-resize outline-none"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize Easel Agent"
      aria-valuenow={width ?? undefined}
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={MAX_WIDTH}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
    >
      <span className="easel-sidebar-resize-line !left-0" />
    </div>
  );
}

const FOCUSABLE =
  "button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex='-1'])";

/**
 * On a phone the panel is a modal sheet over the page, so Tab and Shift+Tab go round inside it
 * instead of wandering off to the page hidden underneath.
 */
function keepFocusInside(event: React.KeyboardEvent<HTMLElement>) {
  if (event.key !== "Tab" || event.defaultPrevented) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el.getClientRects().length > 0 && !el.closest("[inert]"),
  );
  const first = items[0];
  const last = items[items.length - 1];
  if (!first || !last) return;
  const active = document.activeElement;
  if (event.shiftKey ? active === first : active === last) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

async function loadAgent(agentId: string): Promise<AgentInfo | null> {
  try {
    const res = await apiGet<{
      agent: { id: string; name: string; icon: string | null; description?: string };
    }>(`/api/ai/agents/${agentId}`);
    return {
      id: res.agent.id,
      name: res.agent.name,
      icon: res.agent.icon ?? null,
      description: res.agent.description,
    };
  } catch {
    return null;
  }
}

/** The person's one continuing conversation with an agent that keeps one, if they have started it. */
async function continuingThread(agentId: string): Promise<string | null> {
  try {
    return (await apiGet<{ threadId: string | null }>(`/api/ai/agents/${agentId}/conversation`))
      .threadId;
  } catch {
    return null;
  }
}

async function pageTitle(pageId: string): Promise<string | null> {
  try {
    const res = await apiGet<{ title?: string; page?: { title?: string } }>(`/api/pages/${pageId}`);
    return res.page?.title ?? res.title ?? null;
  } catch {
    return null;
  }
}

type Starter = {
  label: string;
  prompt: string;
  send: boolean;
  icon: ReactNode;
  /** A page the prompt is about, sent as an @mention chip rather than spelled out. */
  mention?: RecentPage;
  /** Arrives after the rest (it waits on the reader's recent pages), so it fades in. */
  late?: boolean;
};

type RecentPage = { id: string; title: string };

/** The reader's most recent pages, for starters that name something they were just working on. */
function useRecentPages(skip: boolean): RecentPage[] {
  const [pages, setPages] = useState<RecentPage[]>([]);
  useEffect(() => {
    if (skip) return;
    let live = true;
    apiGet<{ id: string; title: string; kind?: string }[]>("/api/pages/recent")
      .then((rows) => {
        if (live)
          setPages(
            rows
              .filter((r) => r.title?.trim())
              .slice(0, 2)
              .map((r) => ({ id: r.id, title: r.title })),
          );
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [skip]);
  return pages;
}

/**
 * The panel before anything is said: the squiggle, a greeting by name, what it can see, and a
 * few things to start with, shaped by the page that is open or the pages the reader was last in.
 * Below them, the last couple of conversations, so picking one back up is one click.
 */
function Starters({
  page,
  onPick,
  onOpenThread,
}: {
  page: { id: string; title: string } | null;
  onPick: (prompt: string, send: boolean, mention?: RecentPage) => void;
  onOpenThread: (threadId: string) => void;
}) {
  const { user, workspace } = useWorkspace();
  const hour = useLocalHour();
  const recent = useRecentPages(!!page);
  const { threads } = useThreads("", 3);
  // Home already says good evening in big letters beside the panel; there it asks instead.
  const onHome = usePathname() === workspacePath(workspace.slug);
  const hello = onHome
    ? `How can I help, ${firstNameOf(user)}?`
    : `${hour === null ? "Hello" : greeting(hour)}, ${firstNameOf(user)}`;
  const pageName = page ? page.title.trim() || "Untitled" : null;

  const starters: Starter[] = page
    ? [
        {
          label: "Summarise this page",
          prompt: "Summarise this page in a few bullet points.",
          send: true,
          icon: <AlignLeft size={16} />,
        },
        {
          label: "Tighten the writing",
          prompt: "Suggest edits that make this page clearer and shorter.",
          send: true,
          icon: <PenLine size={16} />,
        },
        {
          label: "Find related pages",
          prompt: "Find pages related to this one and say how they connect.",
          send: true,
          icon: <Search size={16} />,
        },
        {
          label: "Turn it into tasks",
          prompt: "Turn the action items on this page into a task database.",
          send: false,
          icon: <ListChecks size={16} />,
        },
      ]
    : [
        {
          label: "What changed this week?",
          prompt: "What changed in the workspace this week? Group it by project.",
          send: true,
          icon: <Clock size={16} />,
        },
        {
          label: "What needs my attention?",
          prompt:
            "Look through recent pages, comments and task databases and tell me what needs my attention.",
          send: true,
          icon: <ListChecks size={16} />,
        },
        {
          label: "Draft a project brief",
          prompt: "Draft a project brief page for ",
          send: false,
          icon: <PenLine size={16} />,
        },
        // Last, so the rows above don't move when the reader's recent pages arrive.
        ...recent.slice(0, 1).map((r) => ({
          late: true,
          label: `Catch me up on “${r.title}”`,
          prompt: "Catch me up on this page: what it says and what changed lately.",
          mention: r,
          send: true,
          icon: <FileText size={16} />,
        })),
      ];

  const earlier = (threads ?? []).filter((t) => t.title?.trim()).slice(0, 3);

  return (
    <ArriveOnce id="agent-greeting" className="agent-greeting flex flex-col gap-5 pt-7">
      <div className="flex flex-col items-start gap-3">
        <EaselAgentFace size={44} className="text-[var(--text-secondary)]" />
        <div className="flex flex-col gap-1">
          <h2
            className={cn(
              "text-[20px] font-semibold leading-[26px] tracking-[-0.01em] text-[var(--text-primary)] transition-opacity duration-[var(--dur-fade)]",
              hour === null && !onHome ? "opacity-0" : "opacity-100",
            )}
          >
            {hello}
          </h2>
          <p className="text-[14px] leading-[20px] text-[var(--text-secondary)] [text-wrap:pretty]">
            {pageName ? (
              <>
                I’m looking at{" "}
                <span className="font-medium text-[var(--text-primary)]">{pageName}</span> with you.
                What should we do with it?
              </>
            ) : (
              <>
                Ask me anything about {workspace.name}. I answer with sources, and I can make or
                edit pages and databases for you.
              </>
            )}
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-px">
        {starters.map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() => onPick(s.prompt, s.send, s.mention)}
            className={cn(
              "agent-starter easel-hover group -mx-2 flex min-h-8 items-center gap-2.5 rounded-[6px] px-2 py-1 text-left text-[14px] leading-[20px] text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)] active:bg-[var(--bg-active)]",
              s.late && "ai-fade",
            )}
          >
            <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-tertiary)] transition-colors group-hover:text-[var(--ai-text)]">
              {s.icon}
            </span>
            <span className="min-w-0 flex-1 truncate">{s.label}</span>
          </button>
        ))}
      </div>
      {earlier.length ? (
        // Its own fade sits one level in: the greeting's arrival owns the outer box's animation.
        <div>
          <div className="ai-fade flex flex-col gap-px">
            <div className="px-0 pb-1 text-[12px] font-medium text-[var(--text-tertiary)]">
              Pick up where you left off
            </div>
            {earlier.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onOpenThread(t.id)}
                className="easel-hover -mx-2 flex h-8 items-center gap-2.5 rounded-[6px] px-2 text-left text-[14px] text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)] active:bg-[var(--bg-active)]"
              >
                <MessageSquare size={16} className="shrink-0 text-[var(--text-tertiary)]" />
                <span className="min-w-0 flex-1 truncate">{t.title}</span>
                <span className="shrink-0 text-[12px] text-[var(--text-tertiary)]">
                  {relativeDay(t.lastMessageAt)}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </ArriveOnce>
  );
}

export function AgentPanel({
  page,
  mobile,
  closing,
  onClose,
  composer,
  mode = "sidebar",
}: {
  page: { id: string; title: string } | null;
  mobile: boolean;
  /** Docked beside the page (the default) or a floating card over its corner. */
  mode?: AgentWindowMode;
  closing: boolean;
  onClose: () => void;
  composer: React.RefObject<ComposerHandle | null>;
}) {
  const router = useRouter();
  const { workspace } = useWorkspace();
  const conversation = usePanelChat();
  const state = useConversation(conversation);
  const [historyOpen, setHistoryOpen] = useState(false);
  // On a phone the sheet keeps to what the keyboard leaves visible, so the composer sits on it.
  const visible = useVisibleViewport(mobile);

  const navigate = useCallback(
    (url: string) => {
      router.push(url);
      if (mobile) onClose();
    },
    [router, mobile, onClose],
  );

  const title =
    state.agent?.name ?? (state.title || (state.messages.length ? "New chat" : "Easel Agent"));
  const fullPage = state.threadId
    ? workspacePath(workspace.slug, `ai/chat/${state.threadId}`)
    : workspacePath(workspace.slug, "ai");

  const floating = !mobile && mode === "floating";

  return (
    <aside
      className={cn(
        "flex flex-col bg-[var(--bg-primary)]",
        mobile
          ? "easel-sheet fixed inset-0 z-50"
          : floating
            ? "easel-agent-float fixed right-4 z-40 w-[var(--panel-width)] overflow-hidden rounded-[12px] border border-[var(--border)]"
            : "easel-panel-slot relative h-full border-l border-[var(--border)]",
      )}
      data-state={closing ? "closed" : "open"}
      data-mode={floating ? "floating" : undefined}
      style={
        floating
          ? {
              bottom: 16,
              // About two thirds of the window, never taller than it has room for.
              height: "min(66.667dvh, calc(100dvh - 32px))",
              boxShadow: "var(--shadow-popover)",
            }
          : mobile
            ? visible
              ? {
                  top: visible.top,
                  bottom: "auto",
                  height: visible.height,
                  paddingTop: "var(--safe-top)",
                }
              : { paddingTop: "var(--safe-top)", paddingBottom: "var(--safe-bottom)" }
            : undefined
      }
      aria-label="Easel Agent"
      {...(mobile ? { role: "dialog", "aria-modal": true, onKeyDown: keepFocusInside } : {})}
    >
      {mobile ? null : <ResizeHandle />}
      <div className="flex h-[var(--topbar-height)] shrink-0 items-center gap-1 pl-3 pr-2 md:w-[calc(var(--panel-width)-1px)]">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center text-[var(--text-secondary)]">
          {state.agent ? (
            <AgentAvatar icon={state.agent.icon} seed={state.agent.id} size={22} />
          ) : (
            <EaselAgentFace size={22} working={state.status === "streaming"} />
          )}
        </span>
        <h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold">{title}</h2>
        <Popover open={historyOpen} onOpenChange={setHistoryOpen}>
          <Tooltip label="Conversations">
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Conversations"
                className="easel-hover easel-press easel-tap-target flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
              >
                <History size={16} />
              </button>
            </PopoverTrigger>
          </Tooltip>
          <PopoverContent align="end" className="w-[320px] p-1">
            <ThreadList
              compact
              activeId={state.threadId}
              onOpen={(thread) => {
                setHistoryOpen(false);
                void openThreadInPanel(thread.id);
                requestAnimationFrame(() => composer.current?.focus());
              }}
            />
          </PopoverContent>
        </Popover>
        <AgentPageButton agentId={state.agent?.id ?? null} />
        <Tooltip label="New chat">
          <button
            type="button"
            aria-label="New chat"
            onClick={() => {
              resetPanelChat(null);
              requestAnimationFrame(() => composer.current?.focus());
            }}
            className="easel-hover easel-press easel-tap-target flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
          >
            <Plus size={16} />
          </button>
        </Tooltip>
        {mobile ? null : (
          <Tooltip label="Open as a page">
            <button
              type="button"
              aria-label="Open as a page"
              onClick={() => {
                router.push(fullPage);
                onClose();
              }}
              className="easel-hover easel-press flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
            >
              <Maximize2 size={16} />
            </button>
          </Tooltip>
        )}
        {mobile ? null : (
          <Menu>
            <Tooltip label="More">
              <MenuTrigger asChild>
                <button
                  type="button"
                  aria-label="More"
                  className="easel-hover easel-press flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] data-[state=open]:bg-[var(--bg-hover)]"
                >
                  <MoreHorizontal size={16} />
                </button>
              </MenuTrigger>
            </Tooltip>
            <MenuContent align="end" className="w-[220px]">
              <MenuLabel>Window</MenuLabel>
              <MenuRadioGroup
                value={mode}
                onValueChange={(next) => {
                  setAgentWindowMode(next as AgentWindowMode);
                  // Full screen leaves the panel for the chat's own page.
                  if (next === "page") {
                    router.push(fullPage);
                    onClose();
                  }
                }}
              >
                {AGENT_WINDOW_MODES.map((m) => (
                  <MenuRadioItem key={m.value} value={m.value}>
                    {m.label}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuContent>
          </Menu>
        )}
        <Tooltip label="Close" shortcut={AGENT_SHORTCUT}>
          <button
            type="button"
            aria-label="Close Easel Agent"
            onClick={onClose}
            className="easel-hover easel-press easel-tap-target flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
          >
            <X size={16} />
          </button>
        </Tooltip>
      </div>
      <div className="flex min-h-0 flex-1 flex-col md:w-[calc(var(--panel-width)-1px)]">
        <ConversationView
          ref={composer}
          conversation={conversation}
          page={page}
          onNavigate={navigate}
          autoFocus={!mobile}
          onEscape={onClose}
          empty={
            state.agent ? (
              <div className="flex flex-col items-start gap-2 pt-6 easel-arrive">
                <AgentAvatar icon={state.agent.icon} seed={state.agent.id} size={40} />
                <h2 className="text-[18px] font-semibold">{state.agent.name}</h2>
                {state.agent.description ? (
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    {state.agent.description}
                  </p>
                ) : null}
              </div>
            ) : (
              <Starters
                page={page}
                onPick={(prompt, send, mention) =>
                  composer.current?.fill(prompt, {
                    send,
                    mentions: mention ? [mention] : undefined,
                  })
                }
                onOpenThread={(threadId) => {
                  void openThreadInPanel(threadId);
                  requestAnimationFrame(() => composer.current?.focus());
                }}
              />
            )
          }
        />
      </div>
    </aside>
  );
}

/**
 * Mounted once by the shell: the panel, the floating launcher, the shortcut and the
 * `openAgent` listener. Memoised: the shell re-renders on every scroll past the top and every
 * page change, and none of that reaches here unless the page itself changes.
 */
export const AgentHost = memo(function AgentHost({
  page,
  mobile,
  besidePanel = false,
}: {
  page: { id: string; title: string } | null;
  mobile: boolean;
  /** Another panel (comments, history) is open on the right: the launcher sits beside it. */
  besidePanel?: boolean;
}) {
  const ai = useAi();
  const enabled = ai.can("agent");
  const open = useAgentPanelOpen();
  const mode = useAgentWindowMode();
  const router = useRouter();
  const { workspace } = useWorkspace();
  const presence = usePresence(open && enabled, 100);
  const composer = useRef<ComposerHandle>(null);
  const pending = useRef<OpenAgentRequest | null>(null);
  const [contextPage, setContextPage] = useState<{ id: string; title: string } | null>(null);
  const unread = useAgentUnread(enabled);
  const opener = useRef<HTMLElement | null>(null);

  const close = useCallback(() => setAgentPanelOpen(false), []);
  const pathname = usePathname();
  // The hub is already the agent: no launcher floating over it.
  const onHub = /^\/w\/[^/]+\/ai(\/|$)/.test(pathname);
  const launcher = usePresence(!open && !onHub, 100);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const lift = useLauncherLift(launcherRef, besidePanel);
  // Full screen mode: opening the agent goes to a new chat on its own page (a phone's sheet is
  // already full screen, so it keeps it).
  const aiPath = workspacePath(workspace.slug, "ai");
  const pageMode = mode === "page" && !mobile;
  const gate = useRef({ pageMode, onHub, aiPath, push: router.push });
  gate.current = { pageMode, onHub, aiPath, push: router.push };
  useEffect(
    () =>
      registerAgentOpenGate(() => {
        const g = gate.current;
        if (!g.pageMode) return false;
        if (!g.onHub) g.push(g.aiPath);
        return true;
      }),
    [],
  );
  // Both hooks run on every render: `a || useB()` would skip the second while the first is true,
  // changing the hook order the moment a reply starts and crashing the whole panel.
  const panelWorking = useConversation(usePanelChat()).status === "streaming";
  const anyWorking = useAnyAgentWorking();
  const launcherWorking = panelWorking || anyWorking;

  // Focus goes back to whatever opened the panel.
  useEffect(() => {
    if (open) {
      opener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      return;
    }
    const back = opener.current;
    opener.current = null;
    if (back?.isConnected && !back.closest("aside[aria-label='Easel Agent']"))
      requestAnimationFrame(() => back.focus({ preventScroll: true }));
  }, [open]);

  // The page that is open, unless a request pointed at another one.
  useEffect(() => setContextPage(null), [page?.id]);
  const effectivePage = contextPage ?? page;

  const apply = useCallback(
    async (request: OpenAgentRequest) => {
      const conversation = panelChat();
      const threadId =
        request.threadId ?? (request.agentId ? await continuingThread(request.agentId) : null);
      if (threadId) await openThreadInPanel(threadId);
      else if (request.agentId && conversation.get().agent?.id !== request.agentId) {
        const agent = await loadAgent(request.agentId);
        resetPanelChat(agent);
      } else if (
        !request.agentId &&
        (request.fresh || (conversation.get().agent && (request.prompt || request.send)))
      ) {
        resetPanelChat(null);
      }
      if (request.pageId && request.pageId !== page?.id) {
        const title = await pageTitle(request.pageId);
        if (title !== null) setContextPage({ id: request.pageId, title });
      }
      const handle = composer.current;
      if (!handle) return;
      if (request.selection) handle.setSelection(request.selection);
      if (request.prompt) handle.fill(request.prompt, { send: !!request.send, mode: request.mode });
      else handle.focus();
    },
    [page?.id],
  );

  useEffect(
    () =>
      onOpenAgent((request) => {
        if (!enabled) return;
        // A prompt, a chosen agent or a thread has to land in the panel, so it opens there;
        // a plain "open the agent" follows the window mode.
        const carries = !!(
          request.prompt ||
          request.send ||
          request.agentId ||
          request.threadId ||
          request.pageId ||
          request.selection
        );
        if (!carries && gate.current.pageMode) {
          if (!gate.current.onHub) gate.current.push(gate.current.aiPath);
          return;
        }
        setAgentPanelOpen(true, { force: true });
        pending.current = request;
        // The composer mounts with the panel; apply once it is there.
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const next = pending.current;
            pending.current = null;
            if (next) void apply(next);
          }),
        );
      }),
    [enabled, apply],
  );

  useEffect(() => {
    const onSkill = (event: Event) => {
      const skill = (event as CustomEvent<SkillPick>).detail;
      if (!skill) return;
      if (panelChat().get().agent) resetPanelChat(null);
      composer.current?.setSkill(skill);
      composer.current?.focus();
    };
    window.addEventListener(AGENT_SKILL_EVENT, onSkill);
    return () => window.removeEventListener(AGENT_SKILL_EVENT, onSkill);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (matches(e, AGENT_SHORTCUT)) {
        e.preventDefault();
        toggleAgentPanel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);

  useEffect(() => {
    if (!mobile || !open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [mobile, open]);

  if (!enabled) return null;
  return (
    <>
      {presence.mounted ? (
        <AgentPanel
          page={effectivePage}
          mobile={mobile}
          mode={mode}
          closing={!open}
          onClose={close}
          composer={composer}
        />
      ) : null}
      {launcher.mounted ? (
        <Tooltip label="Ask Easel Agent" shortcut={AGENT_SHORTCUT} side="left">
          <button
            type="button"
            onClick={() => setAgentPanelOpen(true)}
            aria-label={unread ? `Ask Easel Agent (${unread} unread)` : "Ask Easel Agent"}
            className="agent-launcher easel-press fixed z-30 flex h-11 w-11 items-center justify-center rounded-full outline-none focus-visible:shadow-[var(--shadow-focus)]"
            ref={launcherRef}
            style={{
              right: "16px",
              // Above a composer anchored under it, so its send button stays reachable.
              bottom:
                lift === null
                  ? "calc(var(--safe-bottom, 0px) + 16px)"
                  : `max(calc(var(--safe-bottom, 0px) + 16px), ${lift}px)`,
            }}
            data-agent-launcher
            data-lifted={lift === null ? undefined : true}
            data-beside={besidePanel || undefined}
            data-state={launcher.state}
            data-working={launcherWorking || undefined}
            tabIndex={launcher.state === "closed" ? -1 : undefined}
          >
            <EaselAgentFace size={28} working={launcherWorking} />
            <UnreadBadge count={unread} className="right-0 top-0" />
          </button>
        </Tooltip>
      ) : null}
    </>
  );
});
