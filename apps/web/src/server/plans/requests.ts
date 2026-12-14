import { badRequest, conflict, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { liveUsage } from "../admin/usage";
import { all, db, first } from "../db/client";
import {
  type UpgradeRequestStatus,
  planUpgradeRequests,
  workspace,
  workspaceQuotas,
} from "../db/schema";
import { type PlatformAdminContext, auditEntry } from "../tenancy/platform";
import { getQuotas, invalidateWorkspace } from "../tenancy/workspaces";
import { getPlan, getWorkspacePlan, invalidatePlans, listPlans } from "./index";

/** Everything the workspace's plan page shows: where it is, what it's used, what it could move to. */
export async function planOverview(ws: { id: string; planId: string }) {
  const [plan, plans, quotas, usage, pending, guests] = await Promise.all([
    getWorkspacePlan(ws),
    listPlans(),
    getQuotas(ws.id),
    liveUsage([ws.id]).then((m) => m.get(ws.id)),
    first<{ id: string; to_plan_id: string; created_at: string }>(
      "SELECT id, to_plan_id, created_at FROM plan_upgrade_requests WHERE workspace_id = ? AND status = 'pending'",
      [ws.id],
    ),
    first<{ n: number }>(
      "SELECT COUNT(*) AS n FROM workspace_members WHERE workspace_id = ? AND status = 'active' AND role = 'guest'",
      [ws.id],
    ),
  ]);
  return {
    plan,
    plans: plans.filter((p) => p.isPublic || p.id === plan.id),
    limits: {
      storageBytes: quotas.storageBytes,
      perFileBytes: quotas.perFileBytes,
      maxPages: quotas.maxPages,
      maxMembers: quotas.maxMembers,
      maxGuests: quotas.maxGuests,
      guestInvitesPerDay: quotas.guestInvitesPerDay,
      exportsPerDay: quotas.exportsPerDay,
      apiTokensPerUser: quotas.apiTokensPerUser,
    },
    custom: !!quotas.custom,
    usage: {
      pages: usage?.pages ?? 0,
      storageBytes: usage?.storage_bytes ?? 0,
      members: usage?.members ?? 0,
      guests: guests?.n ?? 0,
    },
    pending: pending
      ? { id: pending.id, toPlanId: pending.to_plan_id, at: pending.created_at }
      : null,
  };
}

export async function createUpgradeRequest(
  ctx: { workspace: { id: string; planId: string }; user: { id: string } },
  input: { toPlanId: string; message?: string; trigger?: string },
): Promise<{ id: string }> {
  const [current, target] = await Promise.all([
    getWorkspacePlan(ctx.workspace),
    getPlan(input.toPlanId),
  ]);
  if (!target || !target.isPublic) throw notFound("That plan doesn't exist");
  if (target.id === current.id) throw badRequest("You're already on that plan");
  const id = newId();
  const now = nowIso();
  try {
    await db()
      .insert(planUpgradeRequests)
      .values({
        id,
        workspaceId: ctx.workspace.id,
        requestedBy: ctx.user.id,
        fromPlanId: current.id,
        toPlanId: target.id,
        trigger: input.trigger?.slice(0, 80) ?? null,
        message: input.message?.trim().slice(0, 1000) || null,
        createdAt: now,
        updatedAt: now,
      });
  } catch {
    throw conflict("You already have an upgrade request open. Withdraw it to send a new one.");
  }
  return { id };
}

export async function withdrawUpgradeRequest(workspaceId: string): Promise<void> {
  const row = await first<{ id: string }>(
    "SELECT id FROM plan_upgrade_requests WHERE workspace_id = ? AND status = 'pending'",
    [workspaceId],
  );
  if (!row) throw notFound("There's no open request");
  await db()
    .update(planUpgradeRequests)
    .set({ status: "withdrawn", updatedAt: nowIso() })
    .where(eq(planUpgradeRequests.id, row.id));
}

export type AdminUpgradeRow = {
  id: string;
  workspace_id: string;
  workspace_name: string;
  workspace_slug: string;
  from_plan_id: string;
  to_plan_id: string;
  trigger: string | null;
  message: string | null;
  status: UpgradeRequestStatus;
  review_note: string | null;
  reviewed_at: string | null;
  created_at: string;
  username: string | null;
  global_name: string | null;
  members: number;
};

export async function listUpgradeRequests(
  status: UpgradeRequestStatus,
): Promise<AdminUpgradeRow[]> {
  return all<AdminUpgradeRow>(
    `SELECT r.id, r.workspace_id, w.name AS workspace_name, w.slug AS workspace_slug,
            r.from_plan_id, r.to_plan_id, r.trigger, r.message, r.status, r.review_note,
            r.reviewed_at, r.created_at, u.username, u.global_name,
            (SELECT COUNT(*) FROM workspace_members m WHERE m.workspace_id = r.workspace_id AND m.status = 'active') AS members
     FROM plan_upgrade_requests r
     JOIN workspace w ON w.id = r.workspace_id
     LEFT JOIN users u ON u.id = r.requested_by
     WHERE r.status = ?
     ORDER BY ${status === "pending" ? "r.created_at ASC" : "COALESCE(r.reviewed_at, r.updated_at) DESC"}
     LIMIT 200`,
    [status],
  );
}

export async function pendingUpgradeCount(): Promise<number> {
  const row = await first<{ n: number }>(
    "SELECT COUNT(*) AS n FROM plan_upgrade_requests WHERE status = 'pending'",
  );
  return row?.n ?? 0;
}

/** Moves a workspace onto a plan. Its limits follow the plan, so any hand-set limits are dropped. */
export async function assignPlan(
  actor: PlatformAdminContext,
  workspaceId: string,
  planId: string,
  opts: { reason?: string; ip: string | null; keepCustomLimits?: boolean },
): Promise<void> {
  const [ws, plan] = await Promise.all([
    db().query.workspace.findFirst({ where: eq(workspace.id, workspaceId) }),
    getPlan(planId),
  ]);
  if (!ws) throw notFound();
  if (!plan) throw badRequest("That plan doesn't exist");
  const now = nowIso();
  const stmts: any[] = [
    db()
      .update(workspace)
      .set({ planId: plan.id, updatedAt: now })
      .where(eq(workspace.id, workspaceId)),
  ];
  if (!opts.keepCustomLimits)
    stmts.push(
      db()
        .insert(workspaceQuotas)
        .values({
          workspaceId,
          ...plan.quotas,
          custom: 0,
          updatedBy: actor.user.id,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: workspaceQuotas.workspaceId,
          set: { ...plan.quotas, custom: 0, updatedBy: actor.user.id, updatedAt: now },
        }),
    );
  stmts.push(
    auditEntry(actor, {
      action: "workspace.plan",
      targetType: "workspace",
      targetId: workspaceId,
      workspaceId,
      reason: opts.reason ?? null,
      metadata: { from: ws.planId, to: plan.id, keepCustomLimits: !!opts.keepCustomLimits },
      ipHash: opts.ip,
      visibleToWorkspace: true,
    }),
  );
  await db().batch(stmts as [any, ...any[]]);
  invalidatePlans();
  invalidateWorkspace(workspaceId);
}

export async function resolveUpgradeRequest(
  actor: PlatformAdminContext,
  id: string,
  decision: "approve" | "decline",
  note: string | undefined,
  ip: string | null,
): Promise<void> {
  const row = await db().query.planUpgradeRequests.findFirst({
    where: eq(planUpgradeRequests.id, id),
  });
  if (!row) throw notFound();
  if (row.status !== "pending") throw conflict("That request has already been dealt with");
  if (decision === "decline" && !note?.trim())
    throw badRequest("Say why, so they know what to do next");
  if (decision === "approve")
    await assignPlan(actor, row.workspaceId, row.toPlanId, {
      reason: note ?? "Upgrade request approved",
      ip,
    });
  const now = nowIso();
  await db().batch([
    db()
      .update(planUpgradeRequests)
      .set({
        status: decision === "approve" ? "approved" : "declined",
        reviewedBy: actor.user.id,
        reviewedAt: now,
        reviewNote: note?.trim() || null,
        updatedAt: now,
      })
      .where(eq(planUpgradeRequests.id, id)),
    auditEntry(actor, {
      action: `plan_request.${decision}`,
      targetType: "plan_request",
      targetId: id,
      workspaceId: row.workspaceId,
      reason: note ?? null,
      metadata: { from: row.fromPlanId, to: row.toPlanId },
      ipHash: ip,
    }),
  ] as [any, ...any[]]);
}
