import { stripLeakedToolCalls } from "@/ai/leaked-tools";
import type { AiStreamEvent, AiSuggestedEdit, AiUsage } from "@/ai/types";

/**
 * A source's address, only if it is an ordinary web link. Sources come from web results and
 * connected tools; anything else (a `javascript:` URL, a malformed one) is dropped here, the one
 * place every citation passes through on its way to the screen.
 */
export function webUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.includes("\\")) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * How an agent's turn is drawn, and stored so a conversation reopens exactly as it looked. One
 * pure reducer folds stream events into parts; the server uses it to save the turn and the
 * browser to draw it live, so the two can never disagree. No React and no server imports.
 */

export type ToolStep = {
  id: string;
  name: string;
  label: string;
  state: "running" | "done" | "error";
  detail?: string;
  /** The conversation this step started (another agent asked to help), to follow or reread. */
  threadId?: string;
};

export type CiteSource = {
  n: number;
  pageId?: string;
  url?: string;
  title: string;
  icon?: string | null;
};

export type AgentPart =
  | { type: "text"; text: string }
  /** A background run thinking aloud on the way ("Let me check…"): kept, folded, never sent. */
  | { type: "thoughts"; text: string }
  | { type: "tools"; steps: ToolStep[] }
  | {
      type: "artifact";
      kind: "page" | "database" | "row" | "image";
      id: string;
      title: string;
      icon?: string | null;
      url?: string;
    }
  | { type: "suggest"; id: string; pageId: string; edits: AiSuggestedEdit[] }
  | { type: "error"; code: string; message: string };

export type AgentTurn = {
  parts: AgentPart[];
  cites: CiteSource[];
  /** Set once the turn is over. */
  finish?: Extract<AiStreamEvent, { t: "done" }>["finish"] | "error";
  usage?: AiUsage;
  /** A background run that looked and had nothing to say: any text is its notes, not a message. */
  quiet?: boolean;
  /** Saved part-way while the reply sleeps waiting on another agent; it carries on live. */
  paused?: boolean;
};

/**
 * A run nobody started by typing (a check-in, a watch, a schedule, another agent's message),
 * kept on the question it was asked so the conversation draws it as a section of the agent's
 * own work rather than as something the person said.
 */
export type RunMark = {
  /** What started it, as `RunKind` names it ("check_in", "watch", "schedule", …). */
  kind: string;
  /** Its heading: "Check-in", "Changes", "Message from Chief of Staff". */
  label: string;
  /** When it started. */
  at: string;
  /** Set once it turned out to have nothing to say. */
  quiet?: boolean;
};

/** What the person sent, with the context they attached. */
export type UserTurn = {
  text: string;
  /** Not the person: a background run's question, drawn as a section (see `RunMark`). */
  run?: RunMark;
  page?: { id: string; title: string } | null;
  selection?: string | null;
  skill?: { id: string; name: string } | null;
  mentions?: { id: string; title: string }[];
  mode?: "ask" | "research";
  /** Files attached to the message. */
  attachments?: ChatAttachment[];
};

/** A file attached to a message: shown under it, read by the agent (see `attachments.ts`). */
export type ChatAttachment = { fileId: string; name: string; mime: string; size: number };

export const emptyTurn = (): AgentTurn => ({ parts: [], cites: [] });

/** Folds one event into a turn. Returns a new object when anything changed. */
export function foldEvent(turn: AgentTurn, event: AiStreamEvent): AgentTurn {
  switch (event.t) {
    case "text": {
      const parts = [...turn.parts];
      const last = parts[parts.length - 1];
      if (last?.type === "text")
        parts[parts.length - 1] = { type: "text", text: last.text + event.v };
      else parts.push({ type: "text", text: event.v });
      return { ...turn, parts };
    }
    case "tool": {
      const step: ToolStep = {
        id: event.id,
        name: event.name,
        label: event.label,
        state: event.state,
        ...(event.detail ? { detail: event.detail } : {}),
        ...(event.threadId ? { threadId: event.threadId } : {}),
      };
      const parts = [...turn.parts];
      const at = parts.findIndex(
        (p) => p.type === "tools" && p.steps.some((s) => s.id === step.id),
      );
      if (at !== -1) {
        const group = parts[at] as Extract<AgentPart, { type: "tools" }>;
        parts[at] = {
          type: "tools",
          steps: group.steps.map((s) =>
            s.id === step.id
              ? { ...s, ...step, label: step.state === "running" ? step.label : s.label }
              : s,
          ),
        };
      } else {
        const last = parts[parts.length - 1];
        if (last?.type === "tools")
          parts[parts.length - 1] = { type: "tools", steps: [...last.steps, step] };
        else parts.push({ type: "tools", steps: [step] });
      }
      return { ...turn, parts };
    }
    case "cite":
      if (turn.cites.some((c) => c.n === event.n)) return turn;
      return {
        ...turn,
        cites: [
          ...turn.cites,
          {
            n: event.n,
            title: event.title,
            ...(event.pageId ? { pageId: event.pageId } : {}),
            ...(webUrl(event.url) ? { url: webUrl(event.url) as string } : {}),
            icon: event.icon ?? null,
          },
        ],
      };
    case "artifact": {
      // The same page touched twice (created, then edited) shows once, with its latest title.
      const parts = turn.parts.filter((p) => !(p.type === "artifact" && p.id === event.id));
      parts.push({
        type: "artifact",
        kind: event.kind,
        id: event.id,
        title: event.title,
        icon: event.icon ?? null,
        ...(event.url ? { url: event.url } : {}),
      });
      return { ...turn, parts };
    }
    case "suggest":
      return {
        ...turn,
        parts: [
          ...turn.parts,
          { type: "suggest", id: event.id, pageId: event.pageId, edits: event.edits },
        ],
      };
    case "error":
      return {
        ...turn,
        parts: [...turn.parts, { type: "error", code: event.code, message: event.message }],
        finish: "error",
      };
    case "done":
      return { ...turn, finish: event.finish, usage: event.usage };
    default:
      return turn;
  }
}

/** Every text part joined: what "Copy" and "Save as page" take. */
export const turnText = (turn: Pick<AgentTurn, "parts">): string =>
  turn.parts
    .filter((p): p is Extract<AgentPart, { type: "text" }> => p.type === "text")
    .map((p) => p.text.trim())
    .filter(Boolean)
    .join("\n\n");

/** Tool steps still marked running when a turn ended (stopped, failed) read as stopped. */
export function settleTurn(turn: AgentTurn): AgentTurn {
  return {
    ...turn,
    parts: turn.parts.map((p) =>
      // Tool calls written out as text never ran and aren't meant for the person.
      p.type === "text"
        ? { ...p, text: stripLeakedToolCalls(p.text) }
        : p.type === "tools" && p.steps.some((s) => s.state === "running")
          ? {
              type: "tools",
              steps: p.steps.map((s) =>
                s.state === "running" ? { ...s, state: "error", detail: s.detail ?? "Stopped" } : s,
              ),
            }
          : p,
    ),
  };
}
