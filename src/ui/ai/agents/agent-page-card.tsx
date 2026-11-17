"use client";

import { useAi } from "@/ai/context";
import { cn } from "@/lib/cn";
import { ApiError, apiGet } from "@/lib/fetcher";
import type { AgentPageDTO } from "@/server/ai/agents/page-summary";
import { Button } from "@/ui/button";
import { ArrowUpRight, ScrollText } from "@/ui/icons";
import { useToast } from "@/ui/toast";
import { Tooltip } from "@/ui/tooltip";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { AgentIcon } from "./agent-icon";

/**
 * Where a person gets to an agent's own page, the one its personality and memory live in.
 *
 *   AgentPageCard        the “Personality and memory” row of the agent editor
 *   EaselAgentPageCard   the same for Easel Agent, on the AI hub
 *   AgentPageButton      the agent panel's header
 *
 * The page itself is an ordinary page (editing, history, comments and the Share dialog all
 * work), so these only fetch where it is, show a short preview and open it.
 */

type State =
  | { status: "loading" }
  | { status: "ready"; page: AgentPageDTO }
  | { status: "failed"; message: string };

const endpointFor = (agentId: string | null) =>
  agentId ? `/api/ai/agents/${agentId}/page` : "/api/ai/agent-page";

/** The page's id and preview for an agent (null: Easel Agent), made on the server if need be. */
function useAgentPage(agentId: string | null, enabled = true): State & { reload: () => void } {
  const [state, setState] = useState<State>({ status: "loading" });
  const load = useCallback(async () => {
    try {
      const res = await apiGet<{ page: AgentPageDTO | null }>(endpointFor(agentId));
      setState(
        res.page
          ? { status: "ready", page: res.page }
          : { status: "failed", message: "This agent has no page yet." },
      );
    } catch (e) {
      setState({
        status: "failed",
        message: e instanceof ApiError ? e.message : "The page couldn’t be loaded.",
      });
    }
  }, [agentId]);
  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);
  return { ...state, reload: () => void load() };
}

const notesLabel = (n: number) => `${n} ${n === 1 ? "note" : "notes"}`;

/** "2 follow-ups, 1 due", or null when it is keeping none. */
const followUpsLabel = (f: AgentPageDTO["followUps"]) =>
  f?.total
    ? `${f.total} ${f.total === 1 ? "follow-up" : "follow-ups"}${f.due ? `, ${f.due} due` : ""}`
    : null;

/** What the page holds, in a couple of lines: how it should sound and what it has kept. */
function Preview({ page }: { page: AgentPageDTO }) {
  if (!page.canOpen)
    return (
      <p className="text-[13px] leading-[1.45] text-[var(--text-secondary)]">
        This page isn’t shared with you.
      </p>
    );
  const follow = followUpsLabel(page.followUps);
  // An untouched page is one quiet line, not two lines of "nothing yet".
  if (!page.personality && !page.notes && !follow)
    return (
      <p className="truncate text-[13px] leading-[1.45] text-[var(--text-tertiary)]">
        No personality written yet · nothing remembered yet
      </p>
    );
  return (
    <>
      <p
        className={
          page.personality
            ? "line-clamp-1 text-[13px] leading-[1.45] text-[var(--text-secondary)]"
            : "text-[13px] leading-[1.45] text-[var(--text-tertiary)]"
        }
      >
        {page.personality || "No personality written yet."}
      </p>
      <p className="truncate text-[12px] leading-[1.45] text-[var(--text-tertiary)]">
        {page.notes
          ? `${notesLabel(page.notes)} in memory${
              follow
                ? ` · ${follow}`
                : page.latest
                  ? ` · latest: ${page.latest.length > 90 ? `${page.latest.slice(0, 89)}…` : page.latest}`
                  : ""
            }`
          : follow
            ? `Nothing in memory yet · ${follow}`
            : "Nothing in memory yet."}
      </p>
    </>
  );
}

/**
 * The row both cards are: an icon, “Personality and memory” with a short preview under it, and
 * “Open page” at the end. The whole row is the target (the button stretches over it), so it
 * reads as a link to a page rather than a box with a button in it.
 */
function PageRow({
  icon,
  state,
  note,
  className,
}: {
  icon: ReactNode;
  state: State & { reload: () => void };
  note?: (page: AgentPageDTO) => ReactNode;
  className?: string;
}) {
  const router = useRouter();
  const page = state.status === "ready" ? state.page : null;
  const openable = !!page?.canOpen;
  return (
    <div
      className={cn(
        "easel-hover relative flex items-start gap-3 rounded-[6px] px-2 py-2.5 has-[:focus-visible]:shadow-[var(--shadow-focus)]",
        openable && "hover:bg-[var(--bg-hover)]",
        className,
      )}
    >
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center text-[18px] text-[var(--text-secondary)]">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="text-[14px] font-medium leading-[1.4]">Personality and memory</h3>
        {page ? (
          <>
            <Preview page={page} />
            {note ? note(page) : null}
          </>
        ) : (
          <p className="text-[13px] leading-[1.45] text-[var(--text-tertiary)]">
            {state.status === "loading"
              ? "Loading…"
              : state.status === "failed"
                ? state.message
                : ""}
          </p>
        )}
      </div>
      {page && openable ? (
        <button
          type="button"
          onClick={() => router.push(`/${page.pageId}`)}
          className="flex h-8 shrink-0 items-center gap-1 rounded-[6px] px-2 text-[13px] text-[var(--text-secondary)] outline-none after:absolute after:inset-0 after:content-['']"
        >
          {page.canEdit ? "Open page" : "Read page"}
          <ArrowUpRight size={14} className="text-[var(--text-tertiary)]" />
        </button>
      ) : null}
      {state.status === "failed" ? (
        <Button size="md" variant="subtle" onClick={state.reload}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

/** The agent editor's “Personality and memory” row. Only for an agent that has been saved. */
export function AgentPageCard({
  agentId,
  name,
  icon,
}: { agentId: string; name: string; icon: string | null }) {
  const state = useAgentPage(agentId);
  const who = name.trim() || "This agent";
  return (
    <section aria-label="Personality and memory" className="mt-6">
      <PageRow
        icon={<AgentIcon icon={icon} seed={agentId} size={28} />}
        state={state}
        note={() => (
          <p className="mt-1 text-[12px] leading-[1.45] text-[var(--text-tertiary)]">
            {who} reads this page every time it works. Tone and quirks go under Personality; Memory
            is what it chooses to keep.
          </p>
        )}
      />
    </section>
  );
}

/**
 * Easel Agent's page, on the AI hub: one for the workspace, which every member can read and
 * admins can edit. Drawn only where Easel Agent is on. It is a single row, so the screen that
 * places it decides the spacing around it.
 */
export function EaselAgentPageCard({ className }: { className?: string }) {
  const ai = useAi();
  const allowed = ai.can("agent");
  const state = useAgentPage(null, allowed);
  if (!allowed || state.status === "failed") return null;
  return (
    <section aria-label="Personality and memory" className={className}>
      <PageRow icon={<ScrollText size={18} />} state={state} />
    </section>
  );
}

/** “Personality and memory” in the agent panel's header: opens the page of whoever is answering. */
export function AgentPageButton({ agentId }: { agentId: string | null }) {
  const router = useRouter();
  const { toast } = useToast();
  const [opening, setOpening] = useState(false);
  const open = async () => {
    setOpening(true);
    try {
      const res = await apiGet<{ page: AgentPageDTO | null }>(endpointFor(agentId));
      if (res.page?.canOpen) router.push(`/${res.page.pageId}`);
      else toast("That page isn’t shared with you.", { tone: "error" });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "The page couldn’t be opened.", { tone: "error" });
    } finally {
      setOpening(false);
    }
  };
  return (
    <Tooltip label="Personality and memory">
      <button
        type="button"
        aria-label="Personality and memory"
        disabled={opening}
        onClick={() => void open()}
        className="easel-hover easel-press easel-tap-target flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] disabled:opacity-40"
      >
        <ScrollText size={16} />
      </button>
    </Tooltip>
  );
}
