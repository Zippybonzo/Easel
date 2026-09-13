import { env } from "../cf";
import type { Job } from "./types";

export async function enqueue(job: Job, delaySeconds?: number): Promise<void> {
  try {
    await env().JOBS.send(job, delaySeconds ? { delaySeconds } : undefined);
  } catch (e) {
    console.error("queue send failed", job.type, e);
  }
}

export async function enqueueMany(jobs: Job[]): Promise<void> {
  if (!jobs.length) return;
  try {
    await env().JOBS.sendBatch(jobs.map((body) => ({ body })));
  } catch (e) {
    console.error("queue batch failed", e);
  }
}
