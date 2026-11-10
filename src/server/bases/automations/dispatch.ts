import { waitUntil } from "@/server/cf";
import { enqueue } from "@/server/queue/producer";

export type TriggerPayload =
  | { kind: "record"; tableId: string; recordId: number; actorId?: string | null }
  | { kind: "form"; formId: string; tableId: string; recordId: number }
  | { kind: "schedule"; at: string }
  | { kind: "webhook"; body: unknown; query: Record<string, string>; receivedAt: string }
  | { kind: "button"; tableId: string; recordId: number; actorId?: string | null };

export type BaseAutomationJob = {
  type: "base_automation";
  baseId: string;
  automationId: string;
  trigger: TriggerPayload;
  depth: number;
  /** Resume a paused or retrying run at a top-level step. */
  runId?: string;
  resumeAt?: number;
};

export type BaseSyncJob = { type: "base_sync"; baseId: string; syncId: string };

/**
 * `next dev` has no queue consumer, so outside production the job runs in the background of
 * the current request instead; delays become timers (capped) there.
 */
const inline = () => process.env.NODE_ENV !== "production";
const MAX_INLINE_DELAY_MS = 120_000;

export async function dispatchRun(
  job: Omit<BaseAutomationJob, "type">,
  delaySeconds?: number,
): Promise<void> {
  const full: BaseAutomationJob = { type: "base_automation", ...job };
  if (inline()) {
    const run = async () => {
      if (delaySeconds)
        await new Promise((r) => setTimeout(r, Math.min(delaySeconds * 1000, MAX_INLINE_DELAY_MS)));
      const { handleBaseAutomationJob } = await import("./run");
      await handleBaseAutomationJob(full).catch((e) => console.error("base automation", e));
    };
    waitUntil(run());
    return;
  }
  await enqueue(full, delaySeconds ? Math.min(delaySeconds, 43_200) : undefined);
}

export async function dispatchSync(job: Omit<BaseSyncJob, "type">): Promise<void> {
  const full: BaseSyncJob = { type: "base_sync", ...job };
  if (inline()) {
    const { handleBaseSyncJob } = await import("../connectors/sync");
    waitUntil(handleBaseSyncJob(full).catch((e) => console.error("base sync", e)));
    return;
  }
  await enqueue(full);
}
