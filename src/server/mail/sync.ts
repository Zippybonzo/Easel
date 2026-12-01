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
