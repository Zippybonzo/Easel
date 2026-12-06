"use client";

import { browserTimeZone, createTypewriter, streamAi } from "@/ai/client";
import { addSuggestions } from "@/ai/suggestions";
import { type AiEffort, type AiStreamEvent, isAiEffort } from "@/ai/types";
import { ApiError, apiGet, apiPost } from "@/lib/fetcher";
import { readStorage, writeStorage } from "@/lib/storage";
import { useSyncExternalStore } from "react";
import { draftKey, loadDraft, saveDraft } from "./drafts";
import { refreshAgentUnread } from "./panel-state";
import {
  type AgentTurn,
  type ChatAttachment,
  type UserTurn,
  emptyTurn,
  foldEvent,
  settleTurn,
} from "./parts";

/**
 * A conversation in the browser: its messages, the turn being streamed and how to send, stop
 * and retry. Kept outside React so the agent panel can close and reopen (or the person can
 * navigate) without losing a reply that is still arriving; the full-page chat makes its own.
 *
 * Text arrives through a typewriter so a bursty provider still reads as steady writing; every
 * other event (tool steps, sources, artifacts) is applied at once.
 */

export type ChatMessage =
  | { id: string; role: "user"; turn: UserTurn; createdAt?: string }
  | { id: string; role: "assistant"; turn: AgentTurn; streaming?: boolean; createdAt?: string };

export type AgentInfo = {
  id: string;
  name: string;
  icon: string | null;
  description?: string;
  /** It keeps one conversation per person: the chat is the agent itself, with no New chat. */
  oneConversation?: boolean;
};

export type ConversationState = {
  threadId: string | null;
  title: string;
  agent: AgentInfo | null;
  messages: ChatMessage[];
  status: "idle" | "loading" | "streaming" | "error";
  /** Loading the conversation failed (not a reply failing, which shows in the turn). */
  loadError: string | null;
  /** The connection to a running reply dropped and is being re-joined. */
  reconnecting: boolean;
  /**
   * A run this view isn't streaming is writing the conversation (a schedule, an agent another
   * agent asked for help): it is read again every few seconds until that run is done.
   */
  following?: boolean;
  /**
   * Agents a reply here started without waiting that are still at work: their answers come
   * back into this conversation, so it is looked at now and then until they have.
   */
  agentsOut?: string[];
  /** Older messages than these are stored ("Show earlier" reads them). */
  hasEarlier?: boolean;
  loadingEarlier?: boolean;
};

/**
 * The last reply as a run nobody here is streaming left it: drawn live while that run still
 * writes it (a sub-agent being followed, a schedule), each step as it happens; settled if the
 * run has stopped without finishing it, so no step is left looking busy.
 */
function liveTail(messages: ChatMessage[], working: boolean): ChatMessage[] {
  const last = messages[messages.length - 1];
  if (last?.role !== "assistant" || last.turn.finish) return messages;
  const out = [...messages];
  out[out.length - 1] = working
    ? { ...last, streaming: true }
    : { ...last, streaming: false, turn: settleTurn(last.turn) };
  return out;
}

/** Ids made in this tab before the server has saved the message (`u-…`, `a-…`). */
const isLocalId = (id: string) => /^[ua]-/.test(id);

/** How often a conversation another run is writing is read again while it works. */
const FOLLOW_EVERY_MS = 2000;

/** How often a conversation waiting on agents it started is looked in on. */
const WATCH_OUT_MS = 5000;

/** The reply-to-come of a followed run that hasn't started yet: one id, so it doesn't redraw. */
const WAITING_ID = "a-waiting";

/** How long to wait between looks at a reply asleep while another agent works. */
const PAUSED_LOOK_MS = [1500, 2500, 4000, 6000];

/** How long to wait before each attempt to re-join a reply whose connection dropped. */
export const REJOIN_DELAYS = [500, 1500, 3500, 7000];

type Run = (options: { signal: AbortSignal; onEvent: (event: AiStreamEvent) => void }) => Promise<{
  finish: string;
  dropped?: boolean;
}>;

/** Waits `ms`, and while the browser says it is offline, for it to come back (up to 20s). */
function pauseUntilOnline(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    const timer = setTimeout(finish, offline ? 20_000 : ms);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      if (typeof window !== "undefined") window.removeEventListener("online", back);
      resolve();
    }
    function back() {
      clearTimeout(timer);
      setTimeout(finish, ms);
    }
    signal.addEventListener("abort", finish);
    if (offline && typeof window !== "undefined") window.addEventListener("online", back);
  });
}

export type SendInput = {
  prompt: string;
  model?: string | null;
  mode?: "ask" | "research";
  /** Thinking effort for this message. Null or unset: the workspace's default. */
  effort?: AiEffort | null;
  /** Set when this sends the last message again, so the server replaces it. */
  retry?: boolean;
  page?: { id: string; title: string } | null;
  selection?: string | null;
  skill?: { id: string; name: string } | null;
  mentions?: { id: string; title: string }[];
  /** Files attached to the message, already uploaded. */
  attachments?: ChatAttachment[];
};

/** Fired with the draft's key when text is put back in a prompt that is already on screen. */
export const DRAFT_RESTORED = "easel:ai-draft-restored";

const THREADS_CHANGED = "easel:ai-threads-changed";
export const announceThreadsChanged = () => window.dispatchEvent(new Event(THREADS_CHANGED));
export const onThreadsChanged = (fn: () => void) => {
  window.addEventListener(THREADS_CHANGED, fn);
  return () => window.removeEventListener(THREADS_CHANGED, fn);
};

let localIds = 0;
const localId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${localIds++}`;

/** Conversations that are streaming right now, by thread id. */
const live = new Map<string, Conversation>();
const liveListeners = new Set<() => void>();
const announceLive = () => {
  for (const listener of liveListeners) listener();
};
export const liveConversation = (threadId: string): Conversation | null =>
  live.get(threadId) ?? null;

export const subscribeLive = (fn: () => void) => {
  liveListeners.add(fn);
  return () => liveListeners.delete(fn);
};

/** The threads being answered in this tab right now. A new set only when it changes. */
let liveSnapshot: ReadonlySet<string> = new Set();
export function liveThreadIds(): ReadonlySet<string> {
  const ids = [...live.keys()];
  if (ids.length !== liveSnapshot.size || ids.some((id) => !liveSnapshot.has(id)))
    liveSnapshot = new Set(ids);
  return liveSnapshot;
}

/** True while any conversation, shown or not, is still working. */
export function useAnyAgentWorking(): boolean {
  return useSyncExternalStore(
    (fn) => {
      liveListeners.add(fn);
      return () => liveListeners.delete(fn);
    },
    () => live.size > 0,
    () => false,
  );
}

export class Conversation {
  private state: ConversationState;
  private listeners = new Set<() => void>();
  /** The conversation load whose agents-out watch is running, if any. */
  private outWatch: number | null = null;
  private abort: AbortController | null = null;
  private lastSend: SendInput | null = null;
  /** The stream just read ended because the reply is asleep while another agent works. */
  private paused = false;
  private tracked: string | null = null;
  private loadToken = 0;
  /** Called with the new id when the first message creates the thread. */
  onThreadCreated: ((threadId: string) => void) | null = null;

  constructor(initial?: Partial<ConversationState>) {
    this.state = {
      threadId: null,
      title: "",
      agent: null,
      messages: [],
      status: "idle",
      loadError: null,
      reconnecting: false,
      ...initial,
    };
  }

  get = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(patch: Partial<ConversationState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  /**
   * While a reply is streaming, this conversation can be found again by its thread id, so
   * leaving it (another thread in the panel, another page) and coming back shows the live
   * reply, thinking and tool steps included, instead of a stored copy that has none of it yet.
   */
  private track() {
    const id = this.state.threadId;
    if (!id || !this.working) return;
    if (this.tracked && this.tracked !== id) live.delete(this.tracked);
    this.tracked = id;
    live.set(id, this);
    announceLive();
  }

  private untrack() {
    if (this.tracked && live.get(this.tracked) === this) live.delete(this.tracked);
    this.tracked = null;
    announceLive();
  }

  private updateLast(fn: (turn: AgentTurn) => AgentTurn, streaming = true) {
    const messages = [...this.state.messages];
    const last = messages[messages.length - 1];
    if (last?.role !== "assistant") return;
    messages[messages.length - 1] = { ...last, turn: fn(last.turn), streaming };
    this.set({ messages });
  }

  get working() {
    return this.state.status === "streaming";
  }

  /** Starts over: a new, empty conversation (optionally with a custom agent). */
  reset(agent: AgentInfo | null = null) {
    this.detach();
    this.loadToken++;
    this.set({
      threadId: null,
      title: "",
      agent,
      messages: [],
      status: "idle",
      loadError: null,
      reconnecting: false,
      following: false,
      hasEarlier: false,
      loadingEarlier: false,
    });
  }

  /** Opens a stored conversation exactly as it looked. */
  async load(threadId: string) {
    if (this.state.threadId === threadId && this.state.messages.length) return;
    this.detach();
    const token = ++this.loadToken;
    this.set({
      threadId,
      title: "",
      messages: [],
      status: "loading",
      loadError: null,
      reconnecting: false,
      following: false,
      hasEarlier: false,
      loadingEarlier: false,
      agent: null,
    });
    try {
      const data = await apiGet<{
        thread: { id: string; title: string };
        agent: AgentInfo | null;
        working?: boolean;
        agentsOut?: string[];
        hasEarlier?: boolean;
        messages: (
          | { id: string; role: "user"; turn: UserTurn }
          | { id: string; role: "assistant"; turn: AgentTurn }
        )[];
      }>(`/api/ai/threads/${threadId}`);
      if (token !== this.loadToken) return;
      this.set({
        title: data.thread.title,
        agent: data.agent,
        messages: liveTail(
          data.messages.map((m) => ({ ...m }) as ChatMessage),
          !!data.working,
        ),
        hasEarlier: !!data.hasEarlier,
        agentsOut: data.agentsOut ?? [],
        status: "idle",
      });
      announceThreadsChanged();
      // Opening it marked an agent's messages read.
      void refreshAgentUnread();
      // Still being answered on the server? Pick the live reply up where it is.
      void this.attach(threadId, token, !!data.working);
      // Or written by a run that has no live reply to join: read it again as it goes.
      this.follow(threadId, token, !!data.working);
      // Or waiting on agents it started: look in now and then for their answer coming back.
      if (!data.working && data.agentsOut?.length) this.watchOut(threadId, token);
    } catch (error) {
      if (token !== this.loadToken) return;
      this.set({
        status: "error",
        loadError:
          error instanceof ApiError && error.status === 404
            ? "This conversation was deleted, or it isn’t yours."
            : "This conversation couldn’t be loaded.",
      });
    }
  }

  /** Reads the page of messages before the first one shown ("Show earlier"). */
  async loadEarlier() {
    const { threadId, messages, hasEarlier, loadingEarlier } = this.state;
    const oldest = messages.find((m) => !isLocalId(m.id));
    if (!threadId || !hasEarlier || loadingEarlier || !oldest) return;
    const token = this.loadToken;
    this.set({ loadingEarlier: true });
    try {
      const data = await apiGet<{ messages: ChatMessage[]; hasEarlier: boolean }>(
        `/api/ai/threads/${threadId}?before=${encodeURIComponent(oldest.id)}`,
      );
      if (token !== this.loadToken || this.state.threadId !== threadId) return;
      const shown = new Set(this.state.messages.map((m) => m.id));
      this.set({
        messages: [...data.messages.filter((m) => !shown.has(m.id)), ...this.state.messages],
        hasEarlier: data.hasEarlier,
        loadingEarlier: false,
      });
    } catch {
      if (token === this.loadToken) this.set({ loadingEarlier: false });
    }
  }

  /** The person pressed Stop: ends the reply on the server too, not just this view of it. */
  stop() {
    const threadId = this.state.threadId;
    if (threadId && this.working) void apiPost(`/api/ai/threads/${threadId}/stop`).catch(() => {});
    this.detach();
  }

  /** Stops watching. The reply, if one is running on the server, carries on. */
  private detach() {
    this.abort?.abort();
    this.abort = null;
  }

  /**
   * What the last message asked: this tab's own send, or, in a conversation opened from
   * history, the stored message read back, so Regenerate and Edit work on either.
   */
  private lastAsk(): SendInput | null {
    for (let i = this.state.messages.length - 1; i >= 0; i--) {
      const message = this.state.messages[i];
      if (message?.role !== "user") continue;
      const turn = message.turn;
      // A background run asked the last question: resending would replace its section, and
      // there is nothing of the person's to send.
      if (turn.run) return null;
      if (this.lastSend) return this.lastSend;
      return {
        prompt: turn.text,
        mode: turn.mode ?? "ask",
        page: turn.page ?? null,
        selection: turn.selection ?? null,
        skill: turn.skill ?? null,
        mentions: turn.mentions ?? [],
      };
    }
    return this.lastSend;
  }

  /** Whether there is a last message to send again (Regenerate, Edit). */
  get canResend(): boolean {
    return !this.working && !!this.lastAsk();
  }

  /** Sends the last message again, replacing the failed or stopped reply. */
  retry() {
    this.resend(null);
  }

  /** Sends the last message again with different words, in place of it and its reply. */
  editLast(prompt: string) {
    if (prompt.trim()) this.resend(prompt.trim());
  }

  private resend(prompt: string | null) {
    const ask = this.lastAsk();
    if (!ask || this.working) return;
    const messages = [...this.state.messages];
    if (messages[messages.length - 1]?.role === "assistant") messages.pop();
    if (messages[messages.length - 1]?.role === "user") messages.pop();
    this.set({ messages });
    void this.send({ ...ask, ...(prompt === null ? {} : { prompt }), retry: true });
  }

  async send(input: SendInput) {
    // Still opening this conversation: a message now would land in a thread that isn't there yet.
    if (this.state.status === "loading") {
      this.keepDraft(input.prompt);
      return;
    }
    if (this.working) {
      // Mid-reply: the agent reads it before its next step rather than it being lost.
      if (!input.retry && input.prompt.trim()) void this.interject(input.prompt.trim());
      return;
    }
    this.lastSend = input;
    const userTurn: UserTurn = {
      text: input.prompt,
      page: input.page ?? null,
      selection: input.selection ?? null,
      skill: input.skill ?? null,
      mentions: input.mentions ?? [],
      mode: input.mode ?? "ask",
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    };
    this.set({
      status: "streaming",
      loadError: null,
      messages: [
        ...this.state.messages,
        { id: localId("u"), role: "user", turn: userTurn },
        { id: localId("a"), role: "assistant", turn: emptyTurn(), streaming: true },
      ],
    });
    const url = `/api/ai/threads/${this.state.threadId ?? "new"}/messages`;
    await this.consume((options) =>
      streamAi(
        url,
        {
          prompt: input.prompt,
          model: this.state.agent ? null : (input.model ?? null),
          mode: input.mode ?? "ask",
          effort: input.effort ?? null,
          retry: input.retry ?? false,
          pageId: input.page?.id ?? null,
          selection: input.selection ?? null,
          skillId: input.skill?.id ?? null,
          mentions: input.mentions?.map((m) => m.id) ?? [],
          agentId: this.state.agent?.id ?? null,
          timeZone: browserTimeZone(),
          ...(input.attachments?.length
            ? { attachments: input.attachments.map((a) => a.fileId) }
            : {}),
        },
        options,
      ),
    );
  }

  /**
   * Re-joins a reply that is still being written on the server (after a refresh, or opening a
   * thread that is mid-answer): the thinking and steps so far replay, then the rest follows.
   */
  private async attach(threadId: string, token: number, working: boolean) {
    if (this.working || token !== this.loadToken) return;
    const messages = [...this.state.messages];
    const last = messages[messages.length - 1];
    // A stored thread that ends with the person's message is waiting for its answer; one that
    // ends with an unfinished reply was saved as it paused while another agent worked, and
    // the live reply (or its pause) takes its place.
    const partial = working && last?.role === "assistant" && !!last.turn.paused;
    if (last?.role !== "user" && !partial) return;
    if (partial) messages[messages.length - 1] = { ...last, streaming: true };
    else messages.push({ id: localId("a"), role: "assistant", turn: emptyTurn(), streaming: true });
    this.set({ status: "streaming", messages });
    if (token !== this.loadToken) return;
    await this.consume(
      (options) =>
        streamAi(`/api/ai/threads/${threadId}/stream`, null, { ...options, method: "GET" }),
      partial,
    );
  }

  /** A message sent while the reply is still being written: it reads it before its next step. */
  async interject(text: string) {
    const threadId = this.state.threadId;
    if (!threadId || !this.working) {
      // The thread is not made yet (the reply has only just started): there is nowhere to
      // deliver it, so it goes back in the prompt rather than vanishing.
      this.keepDraft(text);
      return;
    }
    const id = localId("u");
    const messages = [...this.state.messages];
    // Above the reply that is still growing, which is where it will sit once saved.
    messages.splice(messages.length - 1, 0, {
      id,
      role: "user",
      turn: { text, page: null, selection: null, skill: null, mentions: [], mode: "ask" },
    });
    this.set({ messages });
    try {
      await apiPost(`/api/ai/threads/${threadId}/interject`, { prompt: text });
    } catch (error) {
      // It did not arrive, so it is not shown as sent.
      this.set({ messages: this.state.messages.filter((m) => m.id !== id) });
      // The reply finished a moment before it arrived: send it as a normal message instead.
      if (!this.working && error instanceof ApiError && error.status === 409)
        void this.send({ prompt: text });
      // Anything else never reached the agent: back into the prompt, to try again.
      else this.keepDraft(text);
    }
  }

  /** Puts words the person typed back in their prompt, when sending them did not work out. */
  private keepDraft(text: string) {
    const key = draftKey(this.state.threadId, this.state.agent?.id ?? null);
    // After the prompt has finished clearing itself for the send that just failed.
    setTimeout(() => {
      const kept = loadDraft(key);
      saveDraft(key, kept ? `${text}\n${kept}` : text);
      if (typeof window !== "undefined")
        window.dispatchEvent(new CustomEvent(DRAFT_RESTORED, { detail: key }));
    }, 0);
  }

  private async consume(run: Run, rejoining = false) {
    const abort = new AbortController();
    this.abort = abort;
    this.track();
    try {
      let result = await this.pump(run, abort, rejoining);
      // The reply sleeps while another agent works (its step shows it, with Follow along). Look
      // in now and then, each a quick request that never keeps the conversation's object awake,
      // and re-join the reply once it carries on, or read the stored answer if it already has.
      for (let look = 0; result === "paused" && this.state.threadId; look++) {
        await pauseUntilOnline(
          PAUSED_LOOK_MS[Math.min(look, PAUSED_LOOK_MS.length - 1)] as number,
          abort.signal,
        );
        while (typeof document !== "undefined" && document.hidden && !abort.signal.aborted)
          await pauseUntilOnline(PAUSED_LOOK_MS.at(-1) as number, abort.signal);
        if (abort.signal.aborted) {
          result = "aborted";
          break;
        }
        const threadId = this.state.threadId;
        result = await this.pump(
          (options) =>
            streamAi(`/api/ai/threads/${threadId}/stream`, null, { ...options, method: "GET" }),
          abort,
          true,
        );
        // Offline for a moment while looking: keep waiting rather than call it lost.
        if (result === "dropped") result = "paused";
      }
      // The connection dropped but a reply that someone is waiting for keeps running on the
      // server: re-join it (everything so far replays) rather than call a cut-off answer done.
      for (
        let attempt = 0;
        result === "dropped" && this.state.threadId && attempt < REJOIN_DELAYS.length;
        attempt++
      ) {
        this.set({ reconnecting: true });
        await pauseUntilOnline(REJOIN_DELAYS[attempt] as number, abort.signal);
        if (abort.signal.aborted) {
          result = "aborted";
          break;
        }
        const threadId = this.state.threadId;
        result = await this.pump(
          (options) =>
            streamAi(`/api/ai/threads/${threadId}/stream`, null, { ...options, method: "GET" }),
          abort,
          true,
        );
      }
      if (result === "dropped") {
        this.updateLast(
          (turn) =>
            settleTurn(
              foldEvent(turn, {
                t: "error",
                code: "network",
                message:
                  "Lost the connection while it was replying. It may have finished: reopen this conversation to check.",
              }),
            ),
          false,
        );
      } else if (result === "aborted") {
        this.updateLast((turn) => settleTurn({ ...turn, finish: "cancelled" }), false);
      }
    } finally {
      if (this.abort === abort) this.abort = null;
      this.untrack();
      this.set({ status: "idle", reconnecting: false });
      // The reply started other agents without waiting: their answers come back here.
      const last = this.state.messages.at(-1);
      const threadId = this.state.threadId;
      if (
        threadId &&
        last?.role === "assistant" &&
        last.turn.parts.some(
          (p) => p.type === "tools" && p.steps.some((s) => s.name === "start_agent_task"),
        )
      )
        this.watchOut(threadId, this.loadToken);
      announceThreadsChanged();
    }
  }

  /**
   * Reads one stream into the last message. Text goes through the typewriter; everything else
   * waits for the text before it. Resolves how it ended; a dropped stream leaves the turn open
   * for the caller to re-join.
   */
  private async pump(
    run: Run,
    abort: AbortController,
    rejoining: boolean,
  ): Promise<"finished" | "aborted" | "idle" | "dropped" | "failed" | "paused"> {
    this.paused = false;
    const typewriter = createTypewriter((text) =>
      this.updateLast((turn) => foldEvent(turn, { t: "text", v: text })),
    );
    // `done()` keeps a single waiter, so every caller shares one promise rather than replacing
    // each other's (a replaced waiter never resolves).
    let typing: Promise<void> | null = null;
    const typed = () => {
      typing ??= typewriter.done().finally(() => {
        typing = null;
      });
      return typing;
    };
    // A re-joined stream replays the reply from its start. What is on screen stays until the
    // first event arrives, then gives way to the replay, so there is no blank in between.
    let replaced = !rejoining;
    // Non-text events wait for the text before them, so a step never jumps ahead of words.
    const pending: AiStreamEvent[] = [];
    let draining = false;
    const apply = async (event: AiStreamEvent) => {
      pending.push(event);
      if (draining) return;
      draining = true;
      while (pending.length) {
        const next = pending.shift() as AiStreamEvent;
        if (!replaced) {
          replaced = true;
          this.set({ reconnecting: false });
          this.updateLast(() => emptyTurn());
        }
        if (next.t !== "text") await typed();
        if (next.t === "text") typewriter.push(next.v);
        else this.handle(next);
      }
      draining = false;
    };
    const settled = async () => {
      while (draining) await new Promise((r) => setTimeout(r, 16));
      await typed();
      while (draining) await new Promise((r) => setTimeout(r, 16));
    };

    try {
      const outcome = await run({ signal: abort.signal, onEvent: (event) => void apply(event) });
      if (outcome.finish === "idle") {
        typewriter.flush();
        if (rejoining) {
          // It finished while the connection was down: the stored thread has the whole answer.
          await this.reloadStored();
          return "idle";
        }
        // Nothing was running after all: the stored thread is the whole story.
        const messages = [...this.state.messages];
        const last = messages[messages.length - 1];
        if (last?.role === "assistant" && !last.turn.parts.length) messages.pop();
        this.set({ messages });
        return "idle";
      }
      if (outcome.finish === "aborted") {
        // Stop means stop: drop whatever text was still queued for typing.
        typewriter.flush();
        return "aborted";
      }
      await settled();
      // Asleep while another agent works: not finished, and not a dropped connection either.
      if (this.paused) return "paused";
      if (outcome.dropped) return "dropped";
      this.updateLast(
        (turn) => settleTurn(turn.finish ? turn : { ...turn, finish: "stop" }),
        false,
      );
      return "finished";
    } catch (error) {
      typewriter.flush();
      // Offline while re-joining is one more reason to wait and try again.
      if (rejoining && error instanceof ApiError && error.status === 0) return "dropped";
      const message =
        error instanceof ApiError
          ? error.message
          : "Couldn’t reach Easel. Check your connection and try again.";
      const code = error instanceof ApiError ? error.code : "network";
      this.updateLast((turn) => settleTurn(foldEvent(turn, { t: "error", code, message })), false);
      return "failed";
    }
  }

  /**
   * Follows a conversation that a run nobody streams is writing: reads it again every few
   * seconds until the run is done. Pauses while the tab is hidden, and while a live reply is
   * streaming (that reply is the newer view), and stops when another conversation is opened.
   */
  private follow(threadId: string, token: number, working: boolean) {
    if (token !== this.loadToken) return;
    if (this.state.following !== working) this.set({ following: working });
    if (!working) return;
    setTimeout(async () => {
      if (token !== this.loadToken || this.state.threadId !== threadId) return;
      if (this.working || (typeof document !== "undefined" && document.hidden))
        return this.follow(threadId, token, true);
      try {
        const data = await apiGet<{
          thread: { id: string; title: string };
          working?: boolean;
          hasEarlier?: boolean;
          messages: (
            | { id: string; role: "user"; turn: UserTurn }
            | { id: string; role: "assistant"; turn: AgentTurn }
          )[];
        }>(`/api/ai/threads/${threadId}`);
        if (token !== this.loadToken || this.state.threadId !== threadId) return;
        if (this.working) return this.follow(threadId, token, true);
        // The newest page again, under anything older the person already brought in.
        const first = data.messages[0]?.id;
        const kept = first
          ? this.state.messages.filter((m) => !isLocalId(m.id) && m.id < first)
          : [];
        const messages = liveTail(
          [...kept, ...data.messages.map((m) => ({ ...m }))],
          !!data.working,
        );
        // Asked, and waiting its turn in the queue: shown as about to answer, not as unanswered.
        if (data.working && messages.at(-1)?.role === "user")
          messages.push({ id: WAITING_ID, role: "assistant", turn: emptyTurn(), streaming: true });
        this.set({
          title: data.thread.title,
          messages,
          hasEarlier: kept.length ? this.state.hasEarlier : !!data.hasEarlier,
        });
        if (!data.working) announceThreadsChanged();
        this.follow(threadId, token, !!data.working);
      } catch {
        // Gone, or out of reach: what is on screen stays, and it stops following.
        if (token === this.loadToken) this.set({ following: false });
      }
    }, FOLLOW_EVERY_MS);
  }

  /**
   * Looks in on a conversation whose agents are still out (`agentsOut`), every few seconds and
   * only from D1, until one reports back: that turn is then joined live, like any reply.
   */
  private watchOut(threadId: string, token: number, again = false) {
    // One watch per conversation opened.
    if (!again && this.outWatch === token) return;
    this.outWatch = token;
    const next = () => this.watchOut(threadId, token, true);
    setTimeout(async () => {
      if (token !== this.loadToken || this.state.threadId !== threadId) return;
      if (this.working || (typeof document !== "undefined" && document.hidden)) return next();
      try {
        const data = await apiGet<{
          working?: boolean;
          agentsOut?: string[];
          messages: (
            | { id: string; role: "user"; turn: UserTurn }
            | { id: string; role: "assistant"; turn: AgentTurn }
          )[];
        }>(`/api/ai/threads/${threadId}`);
        if (token !== this.loadToken || this.state.threadId !== threadId) return;
        if (this.working) return next();
        this.set({ agentsOut: data.agentsOut ?? [] });
        const known = new Set(this.state.messages.map((m) => m.id));
        const fresh = data.messages.filter((m) => !known.has(m.id));
        if (fresh.length) {
          // One reported back: its turn shows, and joins live while it is being answered.
          const first = data.messages[0]?.id;
          const kept = first
            ? this.state.messages.filter((m) => !isLocalId(m.id) && m.id < first)
            : [];
          this.set({
            messages: liveTail([...kept, ...data.messages.map((m) => ({ ...m }))], !!data.working),
          });
          announceThreadsChanged();
          void this.attach(threadId, token, !!data.working);
          this.follow(threadId, token, !!data.working);
        }
        if (data.agentsOut?.length) next();
        else this.outWatch = null;
      } catch {
        // Out of reach: try again later rather than give up on the answer.
        next();
      }
    }, WATCH_OUT_MS);
  }

  /** Replaces what is on screen with the stored thread (a reply finished while away). */
  private async reloadStored() {
    const threadId = this.state.threadId;
    if (!threadId) return;
    try {
      const data = await apiGet<{
        thread: { id: string; title: string };
        messages: (
          | { id: string; role: "user"; turn: UserTurn }
          | { id: string; role: "assistant"; turn: AgentTurn }
        )[];
      }>(`/api/ai/threads/${threadId}`);
      if (this.state.threadId !== threadId) return;
      this.set({ title: data.thread.title, messages: data.messages.map((m) => ({ ...m })) });
    } catch {
      this.updateLast(
        (turn) => settleTurn(turn.finish ? turn : { ...turn, finish: "stop" }),
        false,
      );
    }
  }

  private handle(event: AiStreamEvent) {
    if (event.t === "paused") {
      this.paused = true;
      return;
    }
    if (event.t === "meta") {
      if (event.messageId && !event.threadId) {
        // The reply's stored id, once it is saved.
        const messages = [...this.state.messages];
        const last = messages[messages.length - 1];
        if (last?.role === "assistant")
          messages[messages.length - 1] = { ...last, id: event.messageId };
        this.set({ messages });
      }
      if (event.threadId && event.threadId !== this.state.threadId) {
        this.set({ threadId: event.threadId });
        this.track();
        this.onThreadCreated?.(event.threadId);
      }
      if (event.title) {
        this.set({ title: event.title });
        announceThreadsChanged();
      }
      return;
    }
    if (event.t === "suggest")
      addSuggestions({
        id: event.id,
        pageId: event.pageId,
        source: this.state.agent?.name ?? "Easel Agent",
        edits: event.edits,
        createdAt: Date.now(),
      });
    if (event.t === "artifact" && (event.kind === "page" || event.kind === "database"))
      // The sidebar refetches on its own signal; nudge it in this tab without waiting.
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
    this.updateLast((turn) => foldEvent(turn, event));
  }
}

export function useConversation(conversation: Conversation): ConversationState {
  return useSyncExternalStore(conversation.subscribe, conversation.get, conversation.get);
}

/**
 * The panel's conversation: one per tab, alive while the panel is closed. Opening another
 * thread or starting a new chat while this one is still answering swaps in a different
 * `Conversation` and leaves this one running in the background (see `track`), so the answer,
 * its thinking and its steps are all still there when you come back.
 */
let panelConversation: Conversation | null = null;
const panelListeners = new Set<() => void>();
export function panelChat(): Conversation {
  panelConversation ??= new Conversation();
  return panelConversation;
}
function setPanelChat(next: Conversation) {
  panelConversation = next;
  for (const listener of panelListeners) listener();
}
/** The panel's current conversation, re-rendering when it is swapped. */
export function usePanelChat(): Conversation {
  return useSyncExternalStore(
    (fn) => {
      panelListeners.add(fn);
      return () => panelListeners.delete(fn);
    },
    panelChat,
    panelChat,
  );
}

/** Shows a stored or still-streaming thread in the panel without cutting off a live reply. */
export async function openThreadInPanel(threadId: string): Promise<void> {
  const current = panelChat();
  if (current.get().threadId === threadId) return current.load(threadId);
  const running = liveConversation(threadId);
  if (running) return setPanelChat(running);
  if (current.working) {
    const next = new Conversation();
    setPanelChat(next);
    return next.load(threadId);
  }
  return current.load(threadId);
}

/** A new, empty chat (optionally with a custom agent), leaving a live reply to finish. */
export function resetPanelChat(agent: AgentInfo | null = null): void {
  const current = panelChat();
  if (current.working) {
    const next = new Conversation();
    setPanelChat(next);
    next.reset(agent);
  } else current.reset(agent);
}

// ---------------------------------------------------------------------------------------------
// Small per-person memories (this browser only)

const MODEL_KEY = "easel-ai-model";
const RECALL_KEY = "easel-ai-recall";

export const rememberedModel = (workspaceId: string): string | null =>
  readStorage(`${MODEL_KEY}:${workspaceId}`);
export const rememberModel = (workspaceId: string, id: string | null) =>
  writeStorage(`${MODEL_KEY}:${workspaceId}`, id ?? "");

const EFFORT_KEY = "easel-ai-effort";
export const rememberedEffort = (workspaceId: string): AiEffort | null => {
  const v = readStorage(`${EFFORT_KEY}:${workspaceId}`);
  return isAiEffort(v) ? v : null;
};
export const rememberEffort = (workspaceId: string, effort: AiEffort | null) =>
  writeStorage(`${EFFORT_KEY}:${workspaceId}`, effort ?? "");

export const lastPrompt = (): string => readStorage(RECALL_KEY, "session") ?? "";
export const rememberPrompt = (prompt: string) => writeStorage(RECALL_KEY, prompt, "session");
