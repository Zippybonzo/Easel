import { DurableObject } from "cloudflare:workers";
import type { AiStreamEvent } from "@/ai/types";
import { emptyTurn, foldEvent } from "@/ui/ai/agent/parts";
import type { ChatParked, ChatResume, ChatTurnInput } from "../ai/agent/chat";
import type { ParkedResult } from "../ai/agent/types";
import { appendEvent } from "../ai/run-log";
import { sseFrame } from "../ai/sse";
import { type EaselEnv, runWithEnv } from "../cf";

type StartBody = {
  turn: ChatTurnInput;
  prepared: Parameters<typeof import("../ai/agent/chat").streamChatTurn>[1];
};

/** A reply asleep while other agents work: everything it needs to carry on. */
type ParkedState = ChatParked & {
  body: StartBody;
  /** What the reply had streamed, replayed to anyone who looks in while it sleeps. */
  log: AiStreamEvent[];
  /** Messages the person sent while it slept, read once it carries on. */
  inbox: string[];
  /** The parked calls' answers as they come back, by call id. */
  results: Record<string, ParkedResult>;
  parkedAt: number;
  stopped?: boolean;
};

const HEARTBEAT_MS = 15_000;
/** How long a reply waits for another agent before carrying on without its answer. */
const PARK_TIMEOUT_MS = 20 * 60_000;
/** Saved state is split so no stored value comes near the storage's per-value limit. */
const CHUNK_CHARS = 200_000;
const SSE_HEADERS = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-cache, no-transform",
  "x-accel-buffering": "no",
};
const encoder = new TextEncoder();

/**
 * One agent reply, run here instead of inside the browser's request, one object per
 * conversation. The browser only watches: closing the tab or refreshing doesn't stop the run,
 * and coming back replays what has happened so far and follows the rest. Stop is an explicit
 * call. Messages the person sends while it works wait in an inbox the run reads between steps.
 *
 * An object is billed for as long as it is awake, so it sleeps whenever the reply is only
 * waiting on someone else. When the reply asks another agent (`call_agent`), it parks: where it
 * got to is saved in this object's storage, the other agent runs in the queue (where waiting on
 * a model costs nothing), and every open stream is closed, so nothing keeps the object awake.
 * The queue job wakes it with the answer (`/resume`) and the reply carries on where it was;
 * browsers look in now and then meanwhile, and re-join the stream once it is live again. An
 * alarm carries on without the answer if it never comes.
 *
 * Otherwise memory only: the answer itself is saved to D1 by the run. If the object is evicted
 * mid-run (a deploy), the run ends with it and the next look at the conversation finds no live
 * run; a parked reply survives, since its state is in storage.
 */
export class AgentRun extends DurableObject<EaselEnv> {
  private running = false;
  private log: AiStreamEvent[] = [];
  private inbox: string[] = [];
  /**
   * Answers from agents the reply started without waiting (`start_agent_task`) that came back
   * while it was working: read at its next step, or by `collect_agent_results`.
   */
  private early: Record<string, ParkedResult> = {};
  private abort: AbortController | null = null;
  private watchers = new Set<ReadableStreamDefaultController<Uint8Array>>();
  private heartbeat: ReturnType<typeof setInterval> | null = null;

  override async fetch(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    if (request.method === "POST" && pathname === "/start") {
      if (this.running || (await this.isParked()))
        return Response.json({ running: true }, { status: 409 });
      const body = (await request.json()) as StartBody;
      const stream = this.watch();
      this.begin(body);
      return stream;
    }
    if (request.method === "GET" && pathname === "/events") {
      if (this.running) return this.watch();
      // Asleep: what it has done so far, and that it is paused, then the stream ends at once,
      // so a browser looking in never keeps the object awake.
      const parked = await this.loadParked();
      return parked ? this.replay(parked) : new Response(null, { status: 204 });
    }
    if (request.method === "GET" && pathname === "/status")
      return Response.json({ running: this.running || (await this.isParked()) });
    if (request.method === "GET" && pathname === "/waiting") {
      // Asked by a queued agent before it starts: does anything still wait for its answer? A
      // reply stopped, timed out or already answered (a job delivered twice) does not.
      const callId = searchParams.get("call") ?? "";
      const parked = await this.loadParked();
      const waiting =
        !!parked && !parked.stopped && !!parked.run.work[callId] && !parked.results[callId];
      return Response.json({ waiting });
    }
    if (request.method === "POST" && pathname === "/inbox") {
      const { text } = (await request.json()) as { text?: string };
      if (!text) return Response.json({ running: this.running });
      if (this.running) {
        this.inbox.push(text);
        return Response.json({ running: true });
      }
      const parked = await this.loadParked();
      if (!parked) return Response.json({ running: false });
      parked.inbox.push(text);
      await this.saveParked(parked);
      return Response.json({ running: true });
    }
    if (request.method === "POST" && pathname === "/stop") {
      if (this.running) {
        this.abort?.abort();
        return Response.json({ stopped: true });
      }
      const parked = await this.loadParked();
      if (!parked) return Response.json({ stopped: false });
      // Stopped while asleep: carry on at once, stopped, so the reply is closed and saved. An
      // agent already at work finishes on its own and its answer finds nothing waiting; one
      // still in the queue sees that and doesn't start.
      parked.stopped = true;
      await this.saveParked(parked);
      await this.wake(true);
      return Response.json({ stopped: true });
    }
    if (request.method === "POST" && pathname === "/resume") {
      const { callId, result } = (await request.json()) as {
        callId?: string;
        result?: ParkedResult;
      };
      if (!callId || !result) return Response.json({ ok: false, accepted: false });
      // Working: the run reads it at its next step.
      if (this.running) {
        this.early[callId] ??= result;
        return Response.json({ ok: true, accepted: true });
      }
      const parked = await this.loadParked();
      // Nothing here to give it to: the reply that started it has ended. The caller wakes the
      // conversation with a turn of its own (see `handleSubcallJob`).
      if (!parked) return Response.json({ ok: true, accepted: false });
      if (!parked.results[callId]) {
        parked.results[callId] = result;
        await this.saveParked(parked);
      }
      await this.wake(false);
      return Response.json({ ok: true, accepted: true });
    }
    return new Response("Not found", { status: 404 });
  }

  /** The deadline for a parked reply: carry on with a note for each answer that never came. */
  override async alarm(): Promise<void> {
    const parked = await this.loadParked();
    if (!parked || this.running) return;
    const due = parked.parkedAt + PARK_TIMEOUT_MS;
    if (Date.now() < due - 1000) {
      await this.ctx.storage.setAlarm(due);
      return;
    }
    await this.wake(true);
  }

  /** A stream that replays the log, then follows new events until the run ends. */
  private watch(): Response {
    let mine: ReadableStreamDefaultController<Uint8Array> | null = null;
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        mine = controller;
        for (const event of this.log) controller.enqueue(sseFrame(event));
        if (this.running || !this.log.length) this.watchers.add(controller);
        else controller.close();
      },
      cancel: () => {
        if (mine) this.watchers.delete(mine);
      },
    });
    return new Response(body, { headers: SSE_HEADERS });
  }

  /** A sleeping reply as far as it got, ending with the pause, in one finished response. */
  private replay(parked: ParkedState): Response {
    const frames = [...parked.log, { t: "paused", reason: "" } as AiStreamEvent].map((event) =>
      sseFrame(event),
    );
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        for (const frame of frames) controller.enqueue(frame);
        controller.close();
      },
    });
    return new Response(body, { headers: SSE_HEADERS });
  }

  private emit(event: AiStreamEvent): void {
    appendEvent(this.log, event);
    const frame = sseFrame(event);
    for (const watcher of this.watchers) {
      try {
        watcher.enqueue(frame);
      } catch {
        this.watchers.delete(watcher);
      }
    }
  }

  private begin(body: StartBody, resume?: ChatResume, stopped = false): void {
    this.running = true;
    this.abort = new AbortController();
    if (stopped) this.abort.abort();
    const signal = this.abort.signal;
    this.heartbeat = setInterval(() => {
      for (const watcher of this.watchers) {
        try {
          watcher.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          this.watchers.delete(watcher);
        }
      }
    }, HEARTBEAT_MS);
    void this.execute(body, signal, resume);
  }

  private async execute(body: StartBody, signal: AbortSignal, resume?: ChatResume): Promise<void> {
    let parked: ChatParked | null = null;
    try {
      const { streamChatTurn } = await import("../ai/agent/chat");
      await runWithEnv(this.env, null, async () => {
        for await (const event of streamChatTurn(
          body.turn,
          body.prepared,
          signal,
          {
            interjections: () => this.inbox.splice(0),
            delivered: () => this.early,
            onPark: async (state) => {
              parked = state;
            },
          },
          resume,
        ))
          this.emit(event);
        if (parked) await this.park(body, parked);
      });
    } catch (error) {
      console.error("agent run failed", error);
      this.emit({ t: "error", code: "internal", message: "Something went wrong. Try again." });
    } finally {
      this.running = false;
      this.abort = null;
      if (this.heartbeat) clearInterval(this.heartbeat);
      this.heartbeat = null;
      for (const watcher of this.watchers) {
        try {
          watcher.close();
        } catch {
          // Already closed by the reader.
        }
      }
      this.watchers.clear();
      // The answer is saved, or, parked, the state to carry on from; a later visit reads that.
      this.log = [];
      this.inbox = [];
      this.early = {};
      // An answer that came back while this was still winding down is picked up now.
      if (parked) await this.wake(false);
    }
  }

  /** Saves where the reply got to, then sends the other agents' work to the queue. */
  private async park(body: StartBody, state: ChatParked): Promise<void> {
    const parkedAt = Date.now();
    await this.saveParked({
      ...state,
      body,
      log: [...this.log],
      inbox: this.inbox.splice(0),
      // Answers that came in while it worked and weren't read yet wait with it.
      results: { ...this.early },
      parkedAt,
    });
    await this.ctx.storage.setAlarm(parkedAt + PARK_TIMEOUT_MS);
    // Saved before anything is sent, so an answer can never arrive before there is a reply
    // waiting for it.
    const unsent: Record<string, ParkedResult> = {};
    for (const [callId, work] of Object.entries(state.run.work)) {
      // Waiting on agents already at work (`awaits`): nothing to send.
      if (!work.job) continue;
      try {
        await this.env.JOBS.send({ ...work.job, callId });
      } catch (error) {
        // Not handed off, so nothing will answer: the reply carries on now, told so, rather
        // than waiting out the deadline (see `execute`, which wakes it once it has wound down).
        console.error("park: queue send failed", error);
        const { abandonSubcall } = await import("../ai/agents/subcall");
        unsent[callId] = await abandonSubcall(work.job, "it couldn’t be handed to the other agent");
      }
    }
    if (Object.keys(unsent).length) {
      const saved = await this.loadParked();
      if (saved) await this.saveParked({ ...saved, results: { ...saved.results, ...unsent } });
    }
  }

  /**
   * Carries a parked reply on once every answer is back, or at once when it was stopped or
   * waited too long (`force`), with a note in place of each answer that didn't come.
   */
  private async wake(force: boolean): Promise<void> {
    if (this.running) return;
    const parked = await this.loadParked();
    if (!parked) return;
    const waiting = parked.run.checkpoint.pending.parked;
    const awaitsOf = (id: string) => parked.run.work[id]?.awaits ?? null;
    // A call is answered by its own result, or, waiting on agents already at work, by theirs.
    const answered = (id: string) => {
      const awaits = awaitsOf(id);
      return awaits ? awaits.every((task) => parked.results[task]) : !!parked.results[id];
    };
    const missing = waiting.filter((id) => !answered(id));
    if (missing.length && !force && !parked.stopped) return;
    const results = { ...parked.results };
    const used = new Set<string>(waiting);
    for (const id of waiting) {
      const awaits = awaitsOf(id);
      if (!awaits) continue;
      for (const task of awaits) used.add(task);
      const { combineResults } = await import("../ai/agents/delegate");
      const tasks = (parked.run.checkpoint.delegated ?? []).filter((t) => awaits.includes(t.id));
      results[id] = combineResults(tasks, parked.results);
    }
    for (const id of missing)
      if (!awaitsOf(id))
        results[id] = {
          content: parked.stopped
            ? "Stopped before the other agent answered."
            : "The other agent didn’t answer in time. Carry on without its answer, and say so.",
          isError: true,
        };
    await this.clearParked();
    // The reply carries on from where the browser last saw it: the pause itself is dropped.
    this.log = parked.log.filter((event) => event.t !== "paused");
    this.inbox = parked.inbox;
    // Answers from agents it started that this resume doesn't use are read at its next step.
    this.early = Object.fromEntries(Object.entries(parked.results).filter(([id]) => !used.has(id)));
    let turn = emptyTurn();
    for (const event of this.log) turn = foldEvent(turn, event);
    this.begin(
      parked.body,
      {
        checkpoint: parked.run.checkpoint,
        results,
        turn,
        replyId: parked.replyId,
        titled: parked.titled,
      },
      !!parked.stopped,
    );
  }

  // -------------------------------------------------------------------------------------------
  // Parked state, in this object's storage, split into pieces well under the per-value limit.

  private async isParked(): Promise<boolean> {
    return !!(await this.ctx.storage.get<number>("parked:n"));
  }

  private async loadParked(): Promise<ParkedState | null> {
    const n = await this.ctx.storage.get<number>("parked:n");
    if (!n) return null;
    const keys = Array.from({ length: n }, (_, i) => `parked:${i}`);
    const pieces = await this.ctx.storage.get<string>(keys);
    try {
      return JSON.parse(keys.map((key) => pieces.get(key) ?? "").join("")) as ParkedState;
    } catch (error) {
      console.error("parked reply unreadable", error);
      await this.clearParked();
      return null;
    }
  }

  private async saveParked(state: ParkedState): Promise<void> {
    const json = JSON.stringify(state);
    const n = Math.max(1, Math.ceil(json.length / CHUNK_CHARS));
    const before = (await this.ctx.storage.get<number>("parked:n")) ?? 0;
    const entries: Record<string, unknown> = { "parked:n": n };
    for (let i = 0; i < n; i++)
      entries[`parked:${i}`] = json.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS);
    const keys = Object.keys(entries);
    for (let i = 0; i < keys.length; i += 120)
      await this.ctx.storage.put(
        Object.fromEntries(keys.slice(i, i + 120).map((key) => [key, entries[key]])),
      );
    if (before > n)
      await this.ctx.storage.delete(
        Array.from({ length: before - n }, (_, i) => `parked:${n + i}`),
      );
  }

  private async clearParked(): Promise<void> {
    const n = (await this.ctx.storage.get<number>("parked:n")) ?? 0;
    await this.ctx.storage.delete([
      "parked:n",
      ...Array.from({ length: n }, (_, i) => `parked:${i}`),
    ]);
    await this.ctx.storage.deleteAlarm();
  }
}
