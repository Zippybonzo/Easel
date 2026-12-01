import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { db } from "../db/client";
import { mailUsers } from "../db/schema";

/**
 * Mail follows the person: one mailbox and one Mail database per member, kept in their *home*
 * workspace (the one they first opened Mail in). Mail opened from any other workspace shows
 * the same mail; the screen links across to the home workspace for the database itself.
 */

export type MailHome = typeof mailUsers.$inferSelect;

export async function mailHome(userId: string): Promise<MailHome | null> {
  return (await db().select().from(mailUsers).where(eq(mailUsers.userId, userId)).get()) ?? null;
}

/** The member's home, claimed for `workspaceId` the first time they open Mail. */
export async function ensureMailHome(userId: string, workspaceId: string): Promise<MailHome> {
  const existing = await mailHome(userId);
  if (existing) return existing;
  const now = nowIso();
  await db()
    .insert(mailUsers)
    .values({ userId, workspaceId, createdAt: now, updatedAt: now })
    .onConflictDoNothing();
  return (await mailHome(userId))!;
}
