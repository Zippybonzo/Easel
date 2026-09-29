import { nowIso } from "@/lib/time";
import { eq, lt } from "drizzle-orm";
import { purgeExpiredSessions } from "../auth/session";
import { all, db, run } from "../db/client";
import { createNotification } from "../db/queries/notifications";
import { deletePagePermanently } from "../db/queries/pages";
import { recomputeDatabase, timeDependentDatabases } from "../db/queries/recompute";
import { compactVersions } from "../db/queries/versions";
import { pages } from "../db/schema";
import { enqueue } from "../queue/producer";
import { usageDayFor } from "../tenancy/usage";
import { defaultSettings, defaultWorkspace } from "../tenancy/workspaces";

export async function runDailyCron(): Promise<Record<string, number>> {
  const ws = await defaultWorkspace();
  const retention = ws?.settingsJson.versionRetention ?? defaultSettings().versionRetention;
  const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();

  const toPurge = await all<{ id: string }>(
    "SELECT id FROM pages WHERE archived = 1 AND archived_at IS NOT NULL AND archived_at < ? LIMIT 500",
    [cutoff],
  );
  for (const page of toPurge) await deletePagePermanently(page.id);

  const versionsRemoved = await compactVersions(retention);
  const sessionsRemoved = await purgeExpiredSessions();
  await enqueue({ type: "gc_files" });
  await enqueue({ type: "usage_rollup", day: usageDayFor(new Date()) });
  await run("DELETE FROM jobs_dedup WHERE expires_at < ?", [nowIso()]);

  return {
    pagesPurged: toPurge.length,
    versionsRemoved,
    sessionsRemoved,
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
  const reminders = await sendDueReminders();
  return { workspacesQueued: syncable.length, recomputed, reminders };
}

async function sendDueReminders(): Promise<number> {
  const now = Date.now();
  const horizon = new Date(now + 3600_000).toISOString();
  const rows = await all<{
    page_id: string;
    property_id: string;
    value_json: string | null;
    value_date: string | null;
  }>(
    `SELECT pv.page_id, pv.property_id, pv.value_json, pv.value_date
     FROM property_values pv JOIN properties p ON p.id = pv.property_id
     WHERE p.type = 'date' AND pv.value_date IS NOT NULL AND pv.value_date <= ? AND pv.value_date >= ?`,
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
    const userIds = new Set<string>();
    for (const a of assignees) {
      try {
        for (const id of JSON.parse(a.value_json ?? "[]")) userIds.add(id);
      } catch {}
    }
    if (!userIds.size) {
      const creator = await all<{ created_by: string | null }>(
        "SELECT created_by FROM pages WHERE id = ?",
        [row.page_id],
      );
      if (creator[0]?.created_by) userIds.add(creator[0].created_by);
    }
    for (const userId of userIds) {
      await createNotification({
        userId,
        kind: "date_reminder",
        pageId: row.page_id,
        payload: { date: value.start },
      });
      sent++;
    }
  }
  return sent;
}

export async function runScheduled(cron: string): Promise<void> {
  if (cron === "0 3 * * *") await runDailyCron();
  else await runHourlyCron();
}

export { pages, db, eq, lt };
