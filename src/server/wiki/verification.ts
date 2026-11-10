import {
  type VerificationExpiryOption,
  type VerificationStatus,
  type VerificationValue,
  verificationExpiry,
  verificationStatus,
} from "@/database/properties/verification";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { all, first, run } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { fetchUsers } from "../db/queries/lookup";
import { createNotification } from "../db/queries/notifications";
import type { BacklinksMode, WorkspaceRole } from "../db/schema";
import { atLeast } from "../permissions/types";
import type { PermissionLevel } from "../permissions/types";
import { parseBacklinksMode } from "./backlinks";

const EXPIRY_WINDOW_MS = 7 * 86_400_000;
const EXPIRY_BATCH = 500;

export type VerificationDTO = {
  status: VerificationStatus;
  verifiedBy: { id: string; name: string; avatarUrl?: string | null } | null;
  verifiedAt: string;
  expiresAt: string | null;
};

type VerificationRow = {
  verified_by: string | null;
  verified_at: string | null;
  verification_expires_at: string | null;
};

export function canVerify(level: PermissionLevel, role: WorkspaceRole): boolean {
  return atLeast(level, "full") && role !== "guest";
}

export function assertCanVerify(level: PermissionLevel, role: WorkspaceRole): void {
  if (!canVerify(level, role)) throw forbidden("Only members with full access can verify a page");
}

export async function readVerification(
  pageId: string,
  workspaceId: string,
  now: Date = new Date(),
): Promise<VerificationDTO | null> {
  const row = await first<VerificationRow>(
    "SELECT verified_by, verified_at, verification_expires_at FROM pages WHERE id = ? AND workspace_id = ?",
    [pageId, workspaceId],
  );
  return verificationOf(row, workspaceId, now);
}

/** Everything the page chrome asks for after load, in one read of the page row. */
export async function readPageWikiState(
  pageId: string,
  workspaceId: string,
  now: Date = new Date(),
): Promise<{ verification: VerificationDTO | null; wiki: boolean; backlinksMode: BacklinksMode }> {
  const row = await first<VerificationRow & { wiki: number | null; mode: string | null }>(
    `SELECT verified_by, verified_at, verification_expires_at,
       json_extract(page_settings_json, '$.wiki') AS wiki,
       json_extract(page_settings_json, '$.backlinks') AS mode
     FROM pages WHERE id = ? AND workspace_id = ?`,
    [pageId, workspaceId],
  );
  return {
    verification: await verificationOf(row, workspaceId, now),
    wiki: row?.wiki === 1,
    backlinksMode: parseBacklinksMode(row?.mode),
  };
}

/**
 * What `GET /api/pages/:id/verification` returns, built from a page row the route already
 * has, so the page can render with it instead of fetching it after hydration.
 */
export async function pageExtrasOf(
  page: {
    workspaceId: string | null;
    verifiedBy: string | null;
    verifiedAt: string | null;
    verificationExpiresAt: string | null;
    pageSettingsJson: { wiki?: boolean; backlinks?: unknown } | null;
  },
  level: PermissionLevel,
  role: WorkspaceRole | null,
): Promise<{
  verification: VerificationDTO | null;
  wiki: boolean;
  backlinksMode: BacklinksMode;
  canVerify: boolean;
}> {
  const settings = page.pageSettingsJson;
  return {
    verification: page.workspaceId
      ? await verificationOf(
          {
            verified_by: page.verifiedBy,
            verified_at: page.verifiedAt,
            verification_expires_at: page.verificationExpiresAt,
          },
          page.workspaceId,
          new Date(),
        )
      : null,
    wiki: settings?.wiki === true,
    backlinksMode: parseBacklinksMode(settings?.backlinks),
    canVerify: !!role && canVerify(level, role),
  };
}

async function verificationOf(
  row: VerificationRow | null,
  workspaceId: string,
  now: Date,
): Promise<VerificationDTO | null> {
  if (!row?.verified_at) return null;
  const users = row.verified_by
    ? await fetchUsers([row.verified_by], workspaceId)
    : new Map<string, { id: string; name: string; avatarUrl?: string | null }>();
  const value: VerificationValue = {
    verifiedBy: row.verified_by ?? "",
    verifiedAt: row.verified_at,
    expiresAt: row.verification_expires_at,
  };
  return {
    status: verificationStatus(value, now),
    verifiedBy: row.verified_by
      ? (users.get(row.verified_by) ?? { id: row.verified_by, name: "Former member" })
      : null,
    verifiedAt: row.verified_at,
    expiresAt: row.verification_expires_at,
  };
}

export async function setVerification(input: {
  pageId: string;
  workspaceId: string;
  userId: string;
  expiry: VerificationExpiryOption;
  customDate?: string | null;
  now?: Date;
}): Promise<void> {
  const now = input.now ?? new Date();
  const expiresAt = verificationExpiry(input.expiry, now, input.customDate);
  if (expiresAt === undefined) throw badRequest("Choose an expiry date in the future");
  const page = await first<{ kind: string; archived: number }>(
    "SELECT kind, archived FROM pages WHERE id = ? AND workspace_id = ?",
    [input.pageId, input.workspaceId],
  );
  if (!page) throw notFound("Page not found");
  if (page.archived) throw badRequest("Archived pages cannot be verified");
  await run(
    "UPDATE pages SET verified_by = ?, verified_at = ?, verification_expires_at = ? WHERE id = ? AND workspace_id = ?",
    [input.userId, now.toISOString(), expiresAt, input.pageId, input.workspaceId],
  );
}

export async function clearVerification(pageId: string, workspaceId: string): Promise<void> {
  await run(
    "UPDATE pages SET verified_by = NULL, verified_at = NULL, verification_expires_at = NULL WHERE id = ? AND workspace_id = ?",
    [pageId, workspaceId],
  );
}

type ExpiredRow = {
  id: string;
  title: string;
  workspace_id: string;
  verified_by: string | null;
  verified_at: string;
  verification_expires_at: string;
};

export async function notifyExpiredVerifications(now: Date = new Date()): Promise<number> {
  // The unary + keeps SQLite off pages_archived_idx (every live page in every workspace)
  // so the hourly run reads pages_verification_expiry_idx instead.
  const rows = await all<ExpiredRow>(
    `SELECT p.id, p.title, p.workspace_id, p.verified_by, p.verified_at, p.verification_expires_at
     FROM pages p JOIN workspace w ON w.id = p.workspace_id
     WHERE p.verification_expires_at IS NOT NULL AND p.verified_at IS NOT NULL
       AND p.verification_expires_at <= ? AND p.verification_expires_at > ?
       AND +p.archived = 0 AND w.status = 'active'
     LIMIT ?`,
    [now.toISOString(), new Date(now.getTime() - EXPIRY_WINDOW_MS).toISOString(), EXPIRY_BATCH],
  );
  if (!rows.length) return 0;

  const keyOf = (r: ExpiredRow) => `verification-expired:${r.id}:${r.verified_at}`;
  const seen = new Set<string>();
  for (const slice of chunked(rows.map(keyOf)))
    for (const found of await all<{ key: string }>(
      `SELECT key FROM jobs_dedup WHERE key IN (${placeholders(slice)})`,
      slice,
    ))
      seen.add(found.key);

  const fresh = rows.filter((r) => !seen.has(keyOf(r)));
  if (!fresh.length) return 0;
  const keep = new Date(now.getTime() + 30 * 86_400_000).toISOString();
  let sent = 0;
  for (const row of fresh) {
    await run("INSERT OR IGNORE INTO jobs_dedup (key, expires_at) VALUES (?, ?)", [
      keyOf(row),
      keep,
    ]);
    if (!row.verified_by) continue;
    const id = await createNotification({
      userId: row.verified_by,
      workspaceId: row.workspace_id,
      kind: "verification_expired",
      pageId: row.id,
      payload: { title: row.title, expiredAt: row.verification_expires_at },
    });
    if (id) sent++;
  }
  return sent;
}
