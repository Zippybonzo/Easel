import { AppError } from "@/lib/errors";
import { agentRunStub } from "../../durable-objects/client";
import type { Job } from "../../queue/types";
import type { ParkedResult } from "../agent/types";
import { requireAiForWorkspace } from "../config";
import { releaseReservedRun, runSubAgent } from "./run";
import { reopenRunThread } from "./thread";

type SubcallJob = Extract<Job, { type: "agent_subcall" }>;

/** Tries to hand an answer back to a parked conversation before giving up on it. */
const RESUME_DELAYS_MS = [0, 500, 2000, 5000];

/**
 * Another agent, asked by a reply whose conversation object went to sleep instead of waiting
 * (see `ToolContext.canPark`). It runs here, where waiting on a model costs nothing, writes its
 * own conversation as it goes, and then wakes the object with its answer.
 *
 * The answer is always handed back, whatever happened: a run that couldn't start is a result
 * the caller's model can read, not a reason for the caller to wait forever. An agent nobody
 * waits for any more (the reply was stopped, or a job delivered twice was already answered)
 * doesn't start, and the object takes only the first answer for each call.
 */
export async function handleSubcallJob(job: SubcallJob): Promise<void> {
  const thread = reopenRunThread(job.thread);
  if (!(await stillWaiting(job.conversationId, job.callId))) {
    const note = "Stopped before it started.";
    await thread.finish({ result: null, errorText: note });
    if (job.call.runId) await releaseReservedRun(job.call.runId, note);
    return;
  }
  let result: ParkedResult;
  try {
    const ai = await requireAiForWorkspace(job.workspaceId, "customAgents", job.actor.role);
    result = await runSubAgent({ ai, actor: job.actor, call: job.call, thread });
  } catch (error) {
    if (!(error instanceof AppError))
      console.error("sub-agent job failed", job.call.agentId, error);
    const why = error instanceof AppError ? error.message : "something went wrong";
    await thread.finish({ result: null, errorText: `It couldn’t run: ${why}` });
    if (job.call.runId) await releaseReservedRun(job.call.runId, `It couldn’t run: ${why}`);
    result = {
      content: `${job.call.agentName} couldn’t run: ${why}`,
      detail: job.call.agentName,
      threadId: job.thread.threadId,
      isError: true,
    };
  }
  await resumeParked(job.conversationId, job.callId, result);
}

/**
 * A call whose job never reached the queue: its conversation and reserved run are closed, and
 * the caller gets an answer saying so.
 */
export async function abandonSubcall(
  job: Record<string, unknown>,
  why: string,
): Promise<ParkedResult> {
  const { call, thread } = job as Pick<SubcallJob, "call" | "thread">;
  const errorText = `It couldn’t run: ${why}.`;
  await reopenRunThread(thread)
    .finish({ result: null, errorText })
    .catch(() => {});
  if (call.runId) await releaseReservedRun(call.runId, errorText);
  return {
    content: `${call.agentName} couldn’t run: ${why}.`,
    detail: call.agentName,
    threadId: thread.threadId,
    isError: true,
  };
}

/**
 * Whether the reply that asked still waits for this answer: not stopped, timed out or answered
 * by an earlier delivery of the same job. When the object can't be asked, the agent runs.
 */
async function stillWaiting(conversationId: string, callId: string): Promise<boolean> {
  const stub = agentRunStub(conversationId);
  if (!stub) return true;
  try {
    const res = await stub.fetch(`https://do/waiting?call=${encodeURIComponent(callId)}`);
    if (!res.ok) return true;
    return !!((await res.json()) as { waiting?: boolean }).waiting;
  } catch {
    return true;
  }
}

/**
 * Wakes a parked conversation with one call's answer. If it can't be reached the object's own
 * deadline resumes it with a note instead (see `AgentRun`), so the reply is never left hanging.
 */
export async function resumeParked(
  conversationId: string,
  callId: string,
  result: ParkedResult,
): Promise<void> {
  const stub = agentRunStub(conversationId);
  if (!stub) return;
  for (const delay of RESUME_DELAYS_MS) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      const res = await stub.fetch("https://do/resume", {
        method: "POST",
        body: JSON.stringify({ callId, result }),
      });
      if (res.ok) return;
    } catch (error) {
      console.error("resume parked reply", error);
    }
  }
  console.error("resume parked reply: gave up", conversationId, callId);
}
