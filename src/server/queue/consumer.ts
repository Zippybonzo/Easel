import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { db } from "../db/client";
import { jobFailures } from "../db/schema";
import { jobWorkspaceId } from "./failures";
import { dedupeOk, flushDigest, handleJob } from "./handlers";
import { enqueue } from "./producer";
import { type Job, dedupKey, dedupWindowMs } from "./types";

export async function consumeBatch(batch: MessageBatch<Job>): Promise<void> {
  for (const message of batch.messages) {
    const job = message.body;
    try {
      if (job.type === "notify" && job.kind === "__flush") {
        await flushDigest(job.userId);
        message.ack();
        continue;
      }
      const key = (job as { force?: boolean }).force ? null : dedupKey(job);
      if (key && message.attempts === 1 && !(await dedupeOk(key, dedupWindowMs(job)))) {
        if (job.type === "index_page")
          await enqueue({ type: "index_page", pageId: job.pageId, force: true }, 3);
        message.ack();
        continue;
      }
      await handleJob(job);
      message.ack();
    } catch (error) {
      console.error("job failed", job.type, error);
      if (message.attempts >= 5) {
        const workspaceId = await jobWorkspaceId(job).catch(() => null);
        await db()
          .insert(jobFailures)
          .values({
            id: newId(),
            type: job.type,
            payloadJson: job as unknown as Record<string, any>,
            error: String((error as Error)?.message ?? error),
            attempts: String(message.attempts),
            workspaceId,
            createdAt: nowIso(),
          })
          .onConflictDoNothing();
        message.ack();
      } else {
        message.retry({ delaySeconds: Math.min(300, 2 ** message.attempts) });
      }
    }
  }
}

export { handleJob };
export { listFailures, retryFailure } from "./failures";
