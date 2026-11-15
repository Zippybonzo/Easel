import { ApiError, workspaceHeaders } from "@/lib/fetcher";
import type { AiStreamEvent, AiUsage } from "./types";

/**
 * Reads one of Easel's streamed AI responses. Every streaming endpoint speaks the same
 * `AiStreamEvent` protocol, so the editor, the agent and AI blocks all read it through here.
 */

export type StreamOptions = {
  signal?: AbortSignal;
  onEvent: (event: AiStreamEvent) => void;
};

export type StreamOutcome = {
  /** All `text` events joined. */
  text: string;
  usage: AiUsage | null;
  finish: Extract<AiStreamEvent, { t: "done" }>["finish"] | "error" | "aborted";
  error: { code: string; message: string } | null;
};

export async function streamAi(
  url: string,
  body: unknown,
  { signal, onEvent }: StreamOptions,
): Promise<StreamOutcome> {
  const outcome: StreamOutcome = { text: "", usage: null, finish: "stop", error: null };
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        ...workspaceHeaders(),
        "content-type": "application/json",
        accept: "text/event-stream",
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if ((error as Error)?.name === "AbortError") return { ...outcome, finish: "aborted" };
    throw new ApiError(0, "network", "You appear to be offline. Check your connection and retry.");
  }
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
      outcome.usage = event.usage;
      outcome.finish = event.finish;
    } else if (event.t === "error") {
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
  } catch (error) {
    if ((error as Error)?.name === "AbortError" || signal?.aborted)
      return { ...outcome, finish: "aborted" };
    outcome.finish = "error";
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
  let settle: (() => void) | null = null;
  const reduced =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  const tick = () => {
    raf = 0;
    if (!pending) {
      settle?.();
      settle = null;
      return;
    }
    // Drain a slice proportional to the backlog: a few characters when keeping up, more when
    // behind, so the text never trails the model by more than a fraction of a second.
    const take = reduced ? pending.length : Math.max(2, Math.ceil(pending.length / 8));
    onText(pending.slice(0, take));
    pending = pending.slice(take);
    raf = requestAnimationFrame(tick);
  };

  return {
    push(delta) {
      pending += delta;
      if (!raf) raf = requestAnimationFrame(tick);
    },
    flush() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      if (pending) onText(pending);
      pending = "";
      settle?.();
      settle = null;
    },
    done() {
      if (!pending && !raf) return Promise.resolve();
      return new Promise<void>((resolve) => {
        settle = resolve;
      });
    },
  };
}
