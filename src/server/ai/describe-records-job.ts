import { AppError } from "@/lib/errors";
import { propertyMap } from "../db/queries/database";
import { sessionUserById } from "../files";
import { enqueue } from "../queue/producer";
import type { WorkspaceContext } from "../tenancy/context";
import { getMembership, getWorkspaceById } from "../tenancy/workspaces";
import { requireAiForWorkspace } from "./config";
import { checkRecords, draftRecords, readSentRecords } from "./describe-records";
import { type RecordsTarget, resolveTarget } from "./describe-records-target";
import { rowBatcher } from "./live-rows";

/**
 * Describing rows on the queue (docs/ai.md, "Autofill and describing rows"). The request that
 * asks returns at once; this drafts the rows from the description (or takes the ones the person
 * reviewed), creates them, and sends them to everyone with the database open in one live
 * update, which their view animates in. Databases only: a base's writes publish themselves.
 */

export type DescribeRowsJob = {
  type: "ai_describe_rows";
  workspaceId: string;
  userId: string;
  target: Extract<RecordsTarget, { databaseId: string }>;
  requestId: string;
  /** Draft from this first… */
  description?: string;
  timeZone?: string | null;
  /** …or create these, as a reviewed draft sent them back. */
  records?: { values: Record<string, unknown> }[];
};

export function queueDescribeRows(job: Omit<DescribeRowsJob, "type">): Promise<void> {
  return enqueue({ type: "ai_describe_rows", ...job });
}

/** The asker's workspace context, rebuilt for the queue: they may have left since asking. */
async function contextOf(workspaceId: string, userId: string): Promise<WorkspaceContext | null> {
  const [workspace, membership, user] = await Promise.all([
    getWorkspaceById(workspaceId),
    getMembership(workspaceId, userId),
    sessionUserById(userId),
  ]);
  if (!workspace || !membership || membership.status !== "active" || !user) return null;
  return {
    sessionId: null,
    scopes: null,
    tokenWorkspaceId: null,
    user,
    workspace,
    membership,
    role: membership.role,
  } as unknown as WorkspaceContext;
}

export async function handleDescribeRowsJob(job: DescribeRowsJob): Promise<void> {
  const databaseId = job.target.databaseId;
  const props = await propertyMap(databaseId);
  const live = rowBatcher({
    databaseId,
    actorId: job.userId,
    props,
    whole: true,
    meta: { ai: "describe", requestId: job.requestId, userId: job.userId },
  });
  const fail = (error: string) => live.flush({ done: true, created: 0, error });
  try {
    const ctx = await contextOf(job.workspaceId, job.userId);
    if (!ctx) return void (await fail("You no longer have access to this database."));
    const ai = await requireAiForWorkspace(job.workspaceId, "autofill");
    const adapter = await resolveTarget(ctx, ai, job.target);
    let sent = job.records;
    if (!sent && job.description) {
      const draft = await draftRecords({
        ai,
        userId: job.userId,
        adapter,
        description: job.description,
        timeZone: job.timeZone,
      });
      sent = draft.records.filter((r) => r.title).map((r) => ({ values: r.values }));
    }
    if (!sent?.length)
      return void (await fail(
        "Couldn’t find any rows in that. Try saying what to add, like “three tasks for launch week”.",
      ));
    const checked = await checkRecords(adapter, readSentRecords(sent));
    const usable = checked.records.filter((r) => r.write);
    if (!usable.length) return void (await fail("There was nothing to create."));
    const made = await adapter.create(usable, { quiet: true });
    for (const id of made) if (typeof id === "string") live.written(id);
    await live.flush({
      done: true,
      created: made.filter((id) => id !== null).length,
      failed: made.filter((id) => id === null).length + (sent.length - usable.length),
    });
  } catch (error) {
    await fail(
      error instanceof AppError ? error.message : "Something went wrong writing those rows.",
    );
    if (!(error instanceof AppError)) console.error("describe rows failed", error);
  }
}
