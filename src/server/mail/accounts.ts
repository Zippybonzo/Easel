import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { isValidLocalPart, parseMailDomains } from "@/lib/mail/addresses";
import type { AccountDTO } from "@/lib/mail/types";
import { LABEL_COLORS } from "@/lib/mail/types";
import { nowIso } from "@/lib/time";
import { and, asc, eq } from "drizzle-orm";
import { sealSecret } from "../ai/secrets";
import { env } from "../cf";
import { db, run } from "../db/client";
import { mailAccounts } from "../db/schema";
import { mailHome } from "./home";
import { providerFor } from "./providers";
import { type MailCtx, accountUnread } from "./store";

export type AccountRecord = typeof mailAccounts.$inferSelect;

const MAX_WORKER_ADDRESSES = 5;
/** Addresses that mean something to mail systems and must never belong to one member. */
const RESERVED = new Set([
  "postmaster",
  "abuse",
  "hostmaster",
  "webmaster",
  "root",
  "admin",
  "administrator",
  "noreply",
  "no-reply",
  "mailer-daemon",
  "security",
  "support",
  "info",
]);

export const mailDomains = (): string[] => parseMailDomains(env().MAIL_DOMAINS);

export async function listAccountRecords(ctx: MailCtx): Promise<AccountRecord[]> {
  return db()
    .select()
    .from(mailAccounts)
    .where(and(eq(mailAccounts.workspaceId, ctx.workspaceId), eq(mailAccounts.userId, ctx.userId)))
    .orderBy(asc(mailAccounts.position), asc(mailAccounts.createdAt));
}

export async function getAccount(ctx: MailCtx, id: string): Promise<AccountRecord> {
  const row = await db()
    .select()
    .from(mailAccounts)
    .where(
      and(
        eq(mailAccounts.id, id),
        eq(mailAccounts.workspaceId, ctx.workspaceId),
        eq(mailAccounts.userId, ctx.userId),
      ),
    )
    .get();
  if (!row) throw notFound("That account isn’t connected");
  return row;
}

/** The verified send-as addresses kept on the account (Gmail fills them in as it syncs). */
export function aliasesOf(a: Pick<AccountRecord, "configJson" | "address">) {
  const list = (a.configJson as { sendAs?: { address: string; name: string | null }[] } | null)
    ?.sendAs;
  return Array.isArray(list)
    ? list.filter((x) => x?.address && x.address.toLowerCase() !== a.address.toLowerCase())
    : [];
}

function backfillSummary(a: Pick<AccountRecord, "configJson">): AccountDTO["backfill"] {
  const b = (a.configJson as { backfill?: AccountDTO["backfill"] & { imported?: number } } | null)
    ?.backfill;
  return b ? { state: b.state, imported: b.imported ?? 0, error: b.error ?? null } : null;
}

export function toAccountDTO(a: AccountRecord, unread = 0): AccountDTO {
  return {
    id: a.id,
    kind: a.kind as AccountDTO["kind"],
    status: a.status === "pending" ? "pending" : "active",
    address: a.address,
    name: a.name,
    color: a.color,
    signature: a.signatureJson ?? null,
    syncState: a.syncState as AccountDTO["syncState"],
    syncError: a.syncError,
    lastSyncedAt: a.lastSyncedAt,
    unread,
    aliases: aliasesOf(a),
    backfill: backfillSummary(a),
  };
}

export async function listAccounts(ctx: MailCtx): Promise<AccountDTO[]> {
  const [rows, unread] = await Promise.all([listAccountRecords(ctx), accountUnread(ctx)]);
  return rows.map((a) => toAccountDTO(a, unread.get(a.id) ?? 0));
}

const nextColor = (taken: string[]) =>
  LABEL_COLORS.filter((c) => c !== "gray").find((c) => !taken.includes(c)) ?? "blue";

/** Connects (or reconnects) a Gmail inbox. Reconnecting keeps its mail and refreshes the grant. */
export async function connectGmail(
  ctx: MailCtx,
  input: {
    sub: string;
    email: string;
    name: string | null;
    accessToken: string;
    accessExpiresAt: string;
    refreshToken: string | null;
  },
): Promise<AccountRecord> {
  const existing = (await listAccountRecords(ctx)).find((a) => a.address === input.email);
  const now = nowIso();
  const sealedAccess = await sealSecret(input.accessToken);
  if (existing) {
    if (existing.kind !== "gmail")
      throw conflict("That address is already connected as a worker address");
    await db()
      .update(mailAccounts)
      .set({
        providerRef: input.sub,
        accessToken: sealedAccess,
        accessExpiresAt: input.accessExpiresAt,
        ...(input.refreshToken ? { refreshToken: await sealSecret(input.refreshToken) } : {}),
        syncState: "idle",
        syncError: null,
        updatedAt: now,
      })
      .where(eq(mailAccounts.id, existing.id));
    return { ...existing, syncState: "idle", syncError: null };
  }
  if (!input.refreshToken)
    throw badRequest("Google didn’t grant offline access. Try connecting again.");
  const all_ = await listAccountRecords(ctx);
  const id = newId();
  await db()
    .insert(mailAccounts)
    .values({
      id,
      workspaceId: ctx.workspaceId,
      userId: ctx.userId,
      kind: "gmail",
      address: input.email,
      name: input.name ?? input.email.split("@")[0]!,
      color: nextColor(all_.map((a) => a.color)),
      providerRef: input.sub,
      accessToken: sealedAccess,
      accessExpiresAt: input.accessExpiresAt,
      refreshToken: await sealSecret(input.refreshToken),
      position: all_.length,
      createdAt: now,
      updatedAt: now,
    });
  return getAccount(ctx, id);
}

/** Claims `local@domain` for this member: mail to it arrives in their Mail, and they can send as it. */
export async function claimWorkerAddress(
  ctx: MailCtx,
  input: { localPart: string; domain: string; name?: string | null },
): Promise<AccountRecord> {
  const domain = input.domain.trim().toLowerCase();
  const local = input.localPart.trim().toLowerCase();
  if (!mailDomains().includes(domain)) throw badRequest("Mail isn’t set up for that domain");
  if (!isValidLocalPart(local))
    throw badRequest("Use letters, numbers, dots, dashes and underscores");
  if (RESERVED.has(local)) throw badRequest("That name is reserved");
  const mine = await listAccountRecords(ctx);
  if (mine.some((a) => a.kind === "worker" && a.status === "pending"))
    throw badRequest("You already have an address waiting for approval");
  if (mine.filter((a) => a.kind === "worker").length >= MAX_WORKER_ADDRESSES)
    throw badRequest(`You can have up to ${MAX_WORKER_ADDRESSES} addresses`);
  const address = `${local}@${domain}`;
  const id = newId();
  const now = nowIso();
  try {
    await db()
      .insert(mailAccounts)
      .values({
        id,
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        kind: "worker",
        address,
        name: input.name?.trim() || local,
        color: nextColor(mine.map((a) => a.color)),
        position: mine.length,
        // A worker address is permanent once granted, so a platform admin approves it first.
        status: "pending",
        requestedAt: now,
        createdAt: now,
        updatedAt: now,
      });
  } catch (e) {
    if (/UNIQUE|constraint/i.test(String((e as Error)?.message ?? e)))
      throw conflict(`${address} is taken`);
    throw e;
  }
  return getAccount(ctx, id);
}

export async function updateAccount(
  ctx: MailCtx,
  id: string,
  patch: { name?: string; color?: string; signature?: unknown[] | null },
): Promise<AccountRecord> {
  await getAccount(ctx, id);
  await db()
    .update(mailAccounts)
    .set({
      ...(patch.name?.trim() ? { name: patch.name.trim().slice(0, 80) } : {}),
      ...(patch.color && (LABEL_COLORS as readonly string[]).includes(patch.color)
        ? { color: patch.color }
        : {}),
      ...(patch.signature !== undefined ? { signatureJson: patch.signature } : {}),
      updatedAt: nowIso(),
    })
    .where(eq(mailAccounts.id, id));
  return getAccount(ctx, id);
}

/**
 * Removes the account and everything synced from it. Mail stays safe at the provider.
 * A granted worker address is permanent: only a platform admin, or a member a platform admin
 * has authorised, can release it. A request still waiting can always be withdrawn.
 */
export async function disconnectAccount(ctx: MailCtx, id: string): Promise<void> {
  const account = await getAccount(ctx, id);
  if (account.kind === "worker" && account.status === "active") {
    const home = await mailHome(ctx.userId);
    if (!home?.manageAddresses)
      throw forbidden("Addresses are permanent. Ask a platform admin to release it.");
  }
  await removeAccount(account);
}

/** Deletes an account and its mail, rows and stored files. No permission checks. */
export async function removeAccount(account: AccountRecord): Promise<void> {
  const id = account.id;
  const ctx = { workspaceId: account.workspaceId, userId: account.userId };
  await providerFor(account)
    .disconnect?.(account)
    .catch(() => {});
  // Its emails' pages leave the Mail database with it.
  const { removeRowsOfAccount } = await import("./database");
  await removeRowsOfAccount(account);
  await run(
    "DELETE FROM mail_thread_labels WHERE thread_id IN (SELECT id FROM mail_threads WHERE account_id = ?)",
    [id],
  );
  await run("DELETE FROM mail_messages WHERE account_id = ?", [id]);
  await run("DELETE FROM mail_threads WHERE account_id = ?", [id]);
  await run("UPDATE mail_drafts SET account_id = NULL WHERE account_id = ?", [id]);
  await run("DELETE FROM mail_accounts WHERE id = ?", [id]);
  if (account.kind === "worker") {
    // The received messages and attachments kept in R2 go with it.
    const prefix = `mail/${ctx.workspaceId}/${id}/`;
    let cursor: string | undefined;
    do {
      const page = await env().FILES.list({ prefix, cursor, limit: 500 });
      if (page.objects.length) await env().FILES.delete(page.objects.map((o) => o.key));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
}
