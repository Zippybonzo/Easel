import { nowIso } from "@/lib/time";
import { eq, lt } from "drizzle-orm";
import { deleteOldAiRows } from "../ai/admin";
import { refreshGrantSnapshots } from "../ai/config";
import { purgeOldAnalytics } from "../analytics";
import { purgeExpiredSessions } from "../auth/session";
import type { SessionUser } from "../auth/session";
import { all, db, raw, run } from "../db/client";
import { createNotification } from "../db/queries/notifications";
import { deletePagePermanently } from "../db/queries/pages";
import { recomputeDatabase, timeDependentDatabases } from "../db/queries/recompute";
import { pages } from "../db/schema";
import { runDigests } from "../notifications/digest";
import { queueDiscordDm } from "../notifications/dm";
import { resolvePagePermission } from "../permissions/resolve";
import { enqueue } from "../queue/producer";
import { sendInlineReminders } from "../reminders";
import { sweepOrphanedIndex } from "../search";
import { usageDayFor } from "../tenancy/usage";
import { activeMemberIds, defaultSettings } from "../tenancy/workspaces";
import { notifyExpiredVerifications } from "../wiki/verification";

export type VersionRetention = { fullDays: number; dailyDays: number; weeklyDays: number };

const DAY_MS = 86_400_000;

export function retentionFromSettings(settingsJson: unknown): VersionRetention {
  const fallback = defaultSettings().versionRetention;
  let settings: { versionRetention?: Partial<VersionRetention> } | null = null;
  try {
    settings =
      typeof settingsJson === "string" ? JSON.parse(settingsJson) : (settingsJson as never);
  } catch {
    settings = null;
  }
  const days = (value: unknown, otherwise: number) =>
    typeof value === "number" && Number.isFinite(value) && value > 0 ? value : otherwise;
  return {
    fullDays: days(settings?.versionRetention?.fullDays, fallback.fullDays),
    dailyDays: days(settings?.versionRetention?.dailyDays, fallback.dailyDays),
    weeklyDays: days(settings?.versionRetention?.weeklyDays, fallback.weeklyDays),
  };
}

export async function compactWorkspaceVersions(
  workspaceId: string,
  retention: VersionRetention,
  now = Date.now(),
): Promise<number> {
  const at = (days: number) => new Date(now - days * DAY_MS).toISOString();
  const result = await raw()
    .prepare(
      `DELETE FROM page_versions WHERE id IN (
         SELECT id FROM (
           SELECT v.id, v.created_at,
                  ROW_NUMBER() OVER (
                    PARTITION BY v.page_id,
                      CASE WHEN v.created_at >= ? THEN substr(v.created_at, 1, 10)
                           ELSE strftime('%Y-%W', v.created_at) END
                    ORDER BY v.created_at DESC
                  ) AS rn
           FROM page_versions v JOIN pages p ON p.id = v.page_id
           WHERE p.workspace_id = ? AND v.reason = 'interval' AND v.created_at < ?
         ) WHERE created_at < ? OR rn > 1
       )`,
    )
    .bind(at(retention.dailyDays), workspaceId, at(retention.fullDays), at(retention.weeklyDays))
    .run();
  return result.meta?.changes ?? 0;
}

export async function runDailyCron(): Promise<Record<string, number>> {
  const cutoff = new Date(Date.now() - 30 * DAY_MS).toISOString();

  const toPurge = await all<{ id: string }>(
    `SELECT p.id FROM pages p JOIN workspace w ON w.id = p.workspace_id
     WHERE p.archived = 1 AND p.archived_at IS NOT NULL AND p.archived_at < ? AND w.status = 'active'
       AND p.parent_type <> 'agent'
     LIMIT 500`,
    [cutoff],
  );
  for (const page of toPurge) await deletePagePermanently(page.id);
  const indexRowsRemoved = toPurge.length ? await sweepOrphanedIndex() : 0;

  const workspaces = await all<{ id: string; settings_json: string | null }>(
    "SELECT id, settings_json FROM workspace WHERE status IN ('active', 'suspended')",
  );
  let versionsRemoved = 0;
  for (const ws of workspaces)
    versionsRemoved += await compactWorkspaceVersions(
      ws.id,
      retentionFromSettings(ws.settings_json),
    );

  const analyticsRemoved = await purgeOldAnalytics();
  const sessionsRemoved = await purgeExpiredSessions();
  const purgeable = await all<{ id: string }>(
    "SELECT id FROM workspace WHERE status = 'deleted' AND purge_after IS NOT NULL AND purge_after < ? LIMIT 20",
    [nowIso()],
  );
  for (const ws of purgeable) await enqueue({ type: "purge_workspace", workspaceId: ws.id });
  await enqueue({ type: "gc_files" });
  await enqueue({ type: "gc_r2", prefix: "avatars/" });
  await enqueue({ type: "gc_r2", prefix: "ws/" });
  await enqueue({ type: "usage_rollup", day: usageDayFor(new Date()) });
  await run("DELETE FROM jobs_dedup WHERE expires_at < ?", [nowIso()]);
  const basesPurged = await (await import("../bases/registry")).purgeDeletedBases().catch((e) => {
    console.error("base purge", e);
    return 0;
  });

  // AI housekeeping. Each part is wrapped so one failure never stops the rest of the cron.
  const aiSnapshotsRefreshed = await refreshGrantSnapshots().catch((e) => {
    console.error("ai grant snapshot refresh", e);
    return 0;
  });
  const aiRetention = await deleteOldAiRows().catch((e) => {
    console.error("ai retention", e);
    return { usage: 0, actions: 0 };
  });

  return {
    pagesPurged: toPurge.length,
    indexRowsRemoved,
    versionsRemoved,
    analyticsRemoved,
    sessionsRemoved,
    workspacesPurging: purgeable.length,
    basesPurged,
    aiSnapshotsRefreshed,
    aiUsageRemoved: aiRetention.usage,
    aiActionsRemoved: aiRetention.actions,
  };
}

export async function runHourlyCron(): Promise<Record<string, number>> {
  const syncable = await all<{ id: string }>(
    "SELECT id FROM workspace WHERE status = 'active' AND discord_guild_id IS NOT NULL",
  );
  for (const ws of syncable) await enqueue({ type: "sync_workspace", workspaceId: ws.id });
  const databaseIds = await timeDependentDatabases();
  let recomputed = 0;
  for (const id of databaseIds) recomputed += await recomputeDatabase(id);
  await enqueue({ type: "repeat_templates" });
  const automations = await (await import("../automations/schedule")).runDueAutomations();
  const reminders = await sendDueReminders();
  const verificationsExpired = await notifyExpiredVerifications();
  const digests = await runDigests();
  const baseSchedules = await (await import("../bases/schedules"))
    .runDueBaseSchedules()
    .catch((e) => {
      console.error("base schedules", e);
      return 0;
    });
  // Scheduled custom agents: one indexed read, one queue message per due agent.
  const agentsDue = await (await import("../ai/agents/jobs")).enqueueDueAgents().catch((e) => {
    console.error("agent schedules", e);
    return 0;
  });
  return {
    workspacesQueued: syncable.length,
    recomputed,
    automations,
    agentsDue,
    reminders,
    verificationsExpired,
    digests,
    baseSchedules,
  };
}

export async function sendDueReminders(): Promise<number> {
  const now = Date.now();
  const horizon = new Date(now + 5 * 604_800_000).toISOString();
  const rows = await all<{
    page_id: string;
    property_id: string;
    value_json: string | null;
    value_date: string | null;
    workspace_id: string;
  }>(
    `SELECT pv.page_id, pv.property_id, pv.value_json, pv.value_date, pg.workspace_id
     FROM property_values pv
     JOIN properties p ON p.id = pv.property_id
     JOIN pages pg ON pg.id = pv.page_id
     JOIN workspace w ON w.id = pg.workspace_id
     WHERE p.type = 'date' AND pv.value_date IS NOT NULL AND pv.value_date <= ? AND pv.value_date >= ?
       AND json_extract(pv.value_json, '$.reminder') IS NOT NULL
       AND pg.archived = 0 AND w.status = 'active'`,
    [horizon, new Date(now - 3600_000).toISOString()],
  );

  let sent = 0;
  for (const row of rows) {
    if (!row.value_json) continue;
    let value: { reminder?: { unit: string; amount: number } | null; start?: string } | null = null;
    try {
      value = JSON.parse(row.value_json);
    } catch {
      continue;
    }
    if (!value?.reminder || !value.start) continue;
    const unitMs =
      { minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 604_800_000 }[
        value.reminder.unit
      ] ?? 86_400_000;
    const fireAt = new Date(value.start).getTime() - value.reminder.amount * unitMs;
    if (fireAt > now + 3_600_000 || fireAt < now - 3_600_000) continue;

    const dedupe = `reminder:${row.page_id}:${row.property_id}:${value.start}`;
    const existing = await all<{ key: string }>("SELECT key FROM jobs_dedup WHERE key = ?", [
      dedupe,
    ]);
    if (existing.length) continue;
    await run("INSERT INTO jobs_dedup (key, expires_at) VALUES (?, ?)", [
      dedupe,
      new Date(now + 7 * 86400000).toISOString(),
    ]);

    const assignees = await all<{ value_json: string | null }>(
      `SELECT pv.value_json FROM property_values pv JOIN properties p ON p.id = pv.property_id
       WHERE pv.page_id = ? AND p.type = 'person'`,
      [row.page_id],
    );
    const candidates = new Set<string>();
    for (const a of assignees) {
      try {
        for (const id of JSON.parse(a.value_json ?? "[]"))
          if (typeof id === "string") candidates.add(id);
      } catch {}
    }
    if (!candidates.size) {
      const creator = await all<{ created_by: string | null }>(
        "SELECT created_by FROM pages WHERE id = ?",
        [row.page_id],
      );
      if (creator[0]?.created_by) candidates.add(creator[0].created_by);
    }
    for (const userId of await activeMemberIds(row.workspace_id, [...candidates])) {
      if ((await resolvePagePermission({ id: userId } as SessionUser, row.page_id)) === "none")
        continue;
      const created = await createNotification({
        userId,
        workspaceId: row.workspace_id,
        kind: "date_reminder",
        pageId: row.page_id,
        payload: { date: value.start },
      });
      if (created)
        await queueDiscordDm({
          userId,
          workspaceId: row.workspace_id,
          kind: "date_reminder",
          pageId: row.page_id,
        });
      sent++;
    }
  }
  return sent + (await sendInlineReminders(now));
}

/** Pulls new mail for connected Gmail inboxes; open tabs also sync themselves every minute. */
export const MAIL_SYNC_CRON = "*/10 * * * *";

export async function runScheduled(cron: string): Promise<void> {
  if (cron === MAIL_SYNC_CRON) {
    await (await import("../mail/sync")).queueDueSyncs();
    // Scheduled mail whose queue message went missing still goes out (within ten minutes).
    await (await import("../mail/schedule")).sweepScheduledSends();
    // Chess games whose clock ran out with nobody looking end (and rate) now.
    await (await import("../chat/activities/chess")).sweepFlaggedGames();
  } else if (cron === "0 3 * * *") await runDailyCron();
  else await runHourlyCron();
}

export { pages, db, eq, lt };
