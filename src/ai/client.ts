import { ApiError, workspaceHeaders } from "@/lib/fetcher";
import type { AiStreamEvent, AiUsage } from "./types";

/**
 * Reads one of Easel's streamed AI responses. Every streaming endpoint speaks the same
 * `AiStreamEvent` protocol, so the editor, the agent and AI blocks all read it through here.
 */

/**
 * The browser's IANA time zone ("Europe/London"), sent with a message so the agent's "today"
 * and "this week" are the person's own. Null where the browser won't say.
 */
export function browserTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

export type StreamOptions = {
  signal?: AbortSignal;
  onEvent: (event: AiStreamEvent) => void;
  /** GET re-joins a stream that is already running (no body); the default is POST. */
  method?: "GET" | "POST";
};

export type StreamOutcome = {
  /** All `text` events joined. */
  text: string;
  usage: AiUsage | null;
  finish: Extract<AiStreamEvent, { t: "done" }>["finish"] | "error" | "aborted" | "idle";
  error: { code: string; message: string } | null;
  /**
   * The connection ended before the stream said it was finished (a dropped network, a tab that
   * was asleep). The work may well still be running on the server, so a caller that can
   * re-join should, rather than treat what arrived as the whole answer.
   */
  dropped: boolean;
};

export async function streamAi(
  url: string,
  body: unknown,
  { signal, onEvent, method = "POST" }: StreamOptions,
): Promise<StreamOutcome> {
  const outcome: StreamOutcome = {
    text: "",
    usage: null,
    finish: "stop",
    error: null,
    dropped: false,
  };
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: {
        ...workspaceHeaders(),
        ...(method === "POST" ? { "content-type": "application/json" } : {}),
        accept: "text/event-stream",
      },
      body: method === "POST" ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (error) {
    if ((error as Error)?.name === "AbortError") return { ...outcome, finish: "aborted" };
    throw new ApiError(0, "network", "You appear to be offline. Check your connection and retry.");
  }
  // Nothing was running to re-join.
  if (res.status === 204) return { ...outcome, finish: "idle" };
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    throw new ApiError(
      res.status,
      data?.error?.code ?? "internal",
      data?.error?.message ?? "Something went wrong. Try again.",
    );
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let ended = false;
  const handle = (line: string) => {
    if (!line.startsWith("data:")) return;
    let event: AiStreamEvent;
    try {
      event = JSON.parse(line.slice(5).trim()) as AiStreamEvent;
    } catch {
      return;
    }
    if (event.t === "text") outcome.text += event.v;
    else if (event.t === "done") {
      ended = true;
      outcome.usage = event.usage;
      outcome.finish = event.finish;
    } else if (event.t === "error") {
      ended = true;
      outcome.finish = "error";
      outcome.error = { code: event.code, message: event.message };
    }
    onEvent(event);
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        handle(buffer.slice(0, newline).replace(/\r$/, ""));
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
    }
    if (buffer.trim()) handle(buffer.trim());
    // A stream that simply stops, with no `done` or `error`, was cut off.
    if (!ended) outcome.dropped = true;
  } catch (error) {
    if ((error as Error)?.name === "AbortError" || signal?.aborted)
      return { ...outcome, finish: "aborted" };
    outcome.finish = "error";
    outcome.dropped = true;
    outcome.error = { code: "network", message: "The connection dropped. Try again." };
  }
  return outcome;
}

/**
 * Smooths a bursty token stream into steady typing. Providers deliver text in uneven clumps;
 * drained at a pace that adapts to the backlog it reads as writing rather than as loading.
 * Returns `push` for incoming text and `flush` to finish immediately.
 */
export function createTypewriter(onText: (text: string) => void): {
  push: (delta: string) => void;
  flush: () => void;
  done: () => Promise<void>;
} {
  let pending = "";
  let raf = 0;
  // Every caller of `done()` waits on the same drain; keeping only the latest would leave the
  // earlier ones waiting for ever.
  let waiters: (() => void)[] = [];
  const reduced =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  // A hidden tab gets no animation frames, so nothing would ever drain: write straight through.
  const hidden = () => typeof document !== "undefined" && document.hidden;

  let flushNow = () => {};
  // Listens only while there is text waiting, so a finished stream leaves nothing behind.
  let watching = false;
  const onVisibility = () => {
    if (document.hidden && (pending || raf)) flushNow();
  };
  const watch = (on: boolean) => {
    if (typeof document === "undefined" || watching === on) return;
    watching = on;
    if (on) document.addEventListener("visibilitychange", onVisibility);
    else document.removeEventListener("visibilitychange", onVisibility);
  };

  const settle = () => {
    watch(false);
    const waiting = waiters;
    waiters = [];
    for (const resolve of waiting) resolve();
  };

  const tick = () => {
    raf = 0;
    if (!pending) return settle();
    // Drain a slice proportional to the backlog: a few characters when keeping up, more when
    // behind, so the text never trails the model by more than a fraction of a second.
    const take = reduced || hidden() ? pending.length : Math.max(2, Math.ceil(pending.length / 8));
    onText(pending.slice(0, take));
    pending = pending.slice(take);
    if (pending) raf = requestAnimationFrame(tick);
    else settle();
  };

  const flush = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (pending) onText(pending);
    pending = "";
    settle();
  };

  flushNow = flush;

  return {
    push(delta) {
      pending += delta;
      if (hidden()) return flush();
      watch(true);
      if (!raf) raf = requestAnimationFrame(tick);
    },
    flush,
    done() {
      if (!pending && !raf) return Promise.resolve();
      return new Promise<void>((resolve) => {
        waiters.push(resolve);
      });
    },
  };
}
