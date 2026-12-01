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

export type MailPrefs = {
  /** Show remote images in every email without asking (senders can then see it was opened). */
  loadImages: boolean;
};

/** Preferences ride in the home row's props as `pref:<name>` keys, beside the database mapping. */
export function mailPrefsOf(home: Pick<MailHome, "propsJson"> | null): MailPrefs {
  const raw = (home?.propsJson ?? {}) as Record<string, string>;
  return { loadImages: raw["pref:loadImages"] === "1" };
}

export async function setMailPrefs(userId: string, patch: Partial<MailPrefs>): Promise<MailPrefs> {
  const home = await mailHome(userId);
  if (!home) return mailPrefsOf(null);
  const raw = { ...((home.propsJson ?? {}) as Record<string, string>) };
  if (patch.loadImages !== undefined) raw["pref:loadImages"] = patch.loadImages ? "1" : "0";
  await db()
    .update(mailUsers)
    .set({ propsJson: raw, updatedAt: nowIso() })
    .where(eq(mailUsers.userId, userId));
  return mailPrefsOf({ propsJson: raw });
}
