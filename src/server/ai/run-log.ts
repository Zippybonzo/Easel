import type { AiStreamEvent } from "@/ai/types";

/**
 * The events of an agent run that is still going, kept so a browser that comes back (a
 * refresh, another tab, the panel reopened) can be shown everything so far, thinking included,
 * and then follow the rest live. Streamed words and thinking arrive as hundreds of tiny
 * deltas; adjacent ones of the same kind are joined so the log stays small and a replay is a
 * handful of chunks.
 */
export function appendEvent(log: AiStreamEvent[], event: AiStreamEvent): void {
  const last = log[log.length - 1];
  if (last && (event.t === "text" || event.t === "reasoning") && last.t === event.t) {
    log[log.length - 1] = { t: event.t, v: last.v + event.v };
    return;
  }
  log.push(event);
}
