import { nowIso } from "@/lib/time";
import { and, eq, isNull, lt, ne, notInArray, or } from "drizzle-orm";
import { all, db, run } from "../db/client";
import { mailAccounts } from "../db/schema";
import { enqueue } from "../queue/producer";
import { providerFor } from "./providers";
import { type AccountRecord, ProviderAuthError } from "./providers/types";
import { announceNewThread, publishMail } from "./stream";

/**
 * Runs one provider sync with the bookkeeping every kind shares: one pass at a time per
 * account, state and errors on the account row, new threads announced to open tabs and sent
 * to Auto labels. Never throws.
 */

const STALE_MS = 3 * 60_000;

export async function syncAccount(account: AccountRecord): Promise<number> {
  if (account.status !== "active") return 0;
  if (
    account.syncState === "syncing" &&
    account.syncStartedAt &&
    Date.now() - Date.parse(account.syncStartedAt) < STALE_MS
  )
    return 0;
  await run("UPDATE mail_accounts SET sync_state = 'syncing', sync_started_at = ? WHERE id = ?", [
    nowIso(),
    account.id,
  ]);
  try {
    const result = await providerFor(account).sync(account);
    for (const threadId of result.created) {
      await announceNewThread(threadId);
      await enqueue({ type: "mail_autolabel", threadId });
    }
    // Anything else that moved (read elsewhere, archived on the phone) just refreshes the tab.
    if (result.fetched > result.created.length)
      publishMail(account.workspaceId, account.userId, { kind: "changed" });
    await run(
      "UPDATE mail_accounts SET sync_state = 'idle', sync_error = NULL, last_synced_at = ? WHERE id = ?",
      [nowIso(), account.id],
    );
    return result.fetched;
  } catch (e) {
    const auth = e instanceof ProviderAuthError;
    await run("UPDATE mail_accounts SET sync_state = ?, sync_error = ? WHERE id = ?", [
      auth ? "needs_reauth" : "error",
      ((e as Error)?.message ?? "Sync failed").slice(0, 200),
      account.id,
    ]);
    console.error("mail sync failed", account.id, (e as Error)?.message);
    return 0;
  }
}

/** Cron: a sync for every account that pulls mail, plus each provider's upkeep. */
export async function queueDueSyncs(): Promise<number> {
  const rows = await all<{ id: string }>(
    "SELECT id FROM mail_accounts WHERE kind != 'worker' AND status = 'active' AND sync_state != 'needs_reauth'",
  );
  for (const r of rows) await enqueue({ type: "mail_sync", accountId: r.id });
  await maintainAccounts();
  return rows.length;
}

/**
 * Provider upkeep (renewing Gmail push subscriptions): accounts whose subscription is missing
 * or lapses within a day. Each provider decides whether there is anything to do.
 */
export async function maintainAccounts(): Promise<void> {
  const soon = new Date(Date.now() + 86_400_000).toISOString();
  const due = await db()
    .select()
    .from(mailAccounts)
    .where(
      and(
        eq(mailAccounts.status, "active"),
        notInArray(mailAccounts.kind, ["worker", "retired"]),
        ne(mailAccounts.syncState, "needs_reauth"),
        or(isNull(mailAccounts.pushExpiresAt), lt(mailAccounts.pushExpiresAt, soon)),
      ),
    )
    .limit(50);
  for (const account of due) {
    const provider = (() => {
      try {
        return providerFor(account);
      } catch {
        return null;
      }
    })();
    if (!provider?.maintain) continue;
    await provider
      .maintain(account)
      .catch((e) => console.error("mail upkeep failed", account.id, (e as Error)?.message));
  }
}

export type BackfillState = {
  state: "running" | "done" | "error";
  /** Conversations brought in so far. */
  imported: number;
  /** Conversations looked at so far (held already, or brought in). */
  scanned: number;
  pageToken: string | null;
  error?: string | null;
  updatedAt: string;
};

const backfillOf = (account: AccountRecord): BackfillState | null =>
  ((account.configJson ?? {}) as { backfill?: BackfillState }).backfill ?? null;

async function saveBackfill(account: AccountRecord, backfill: BackfillState): Promise<void> {
  const fresh = await db().query.mailAccounts.findFirst({
    where: (a, { eq: is }) => is(a.id, account.id),
  });
  const config = { ...((fresh?.configJson ?? {}) as Record<string, unknown>), backfill };
  await run("UPDATE mail_accounts SET config_json = ? WHERE id = ?", [
    JSON.stringify(config),
    account.id,
  ]);
}

/** Starts (or restarts) bringing in an account's whole mailbox. Gmail only, for now. */
export async function startBackfill(account: AccountRecord, options: { force?: boolean } = {}) {
  if (account.kind !== "gmail" || account.status !== "active") return false;
  const current = backfillOf(account);
  if (current?.state === "running" && Date.now() - Date.parse(current.updatedAt) < 10 * 60_000)
    return true;
  if (current?.state === "done" && !options.force) return false;
  await saveBackfill(account, {
    state: "running",
    imported: 0,
    scanned: 0,
    pageToken: null,
    updatedAt: nowIso(),
  });
  await enqueue({ type: "mail_backfill", accountId: account.id, pageToken: null });
  return true;
}

/**
 * Queue: one page of an account's mailbox, then the next one queued. New conversations are
 * filed quietly: no "new mail" toasts and no Auto labels for years-old mail.
 */
export async function backfillAccount(accountId: string, pageToken: string | null): Promise<void> {
  const account = await db().query.mailAccounts.findFirst({
    where: (a, { eq: is }) => is(a.id, accountId),
  });
  if (!account || account.kind !== "gmail" || account.status !== "active") return;
  const before = backfillOf(account);
  if (before && before.state !== "running") return;
  const { gmailBackfillPage } = await import("./providers/gmail");
  try {
    const page = await gmailBackfillPage(account, pageToken);
    const next: BackfillState = {
      state: page.next ? "running" : "done",
      imported: (before?.imported ?? 0) + page.stored,
      scanned: (before?.scanned ?? 0) + page.listed,
      pageToken: page.next,
      updatedAt: nowIso(),
    };
    await saveBackfill(account, next);
    if (page.stored) publishMail(account.workspaceId, account.userId, { kind: "changed" });
    if (page.next) await enqueue({ type: "mail_backfill", accountId, pageToken: page.next }, 2);
  } catch (e) {
    await saveBackfill(account, {
      state: "error",
      imported: before?.imported ?? 0,
      scanned: before?.scanned ?? 0,
      pageToken,
      error: ((e as Error)?.message ?? "Import stopped").slice(0, 200),
      updatedAt: nowIso(),
    });
    if (e instanceof ProviderAuthError)
      await run(
        "UPDATE mail_accounts SET sync_state = 'needs_reauth', sync_error = ? WHERE id = ?",
        [(e as Error).message, accountId],
      );
  }
}
