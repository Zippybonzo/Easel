import { badRequest, forbidden } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { eq } from "drizzle-orm";
import { env } from "../cf";
import { db } from "../db/client";
import { users } from "../db/schema";
import { hasDiscordAccount } from "./discord";
import { type SessionUser, refreshUserSessions } from "./session";

/**
 * Profile pictures for people who don't sign in with Discord (Discord's own come from Discord
 * and are refreshed at each sign-in, so they can't be changed here). The browser crops and
 * shrinks the picture to a small square first; the server only checks it and stores it in R2
 * under `avatars/<userId>/<hash>`. The URL names the content, so it can be cached for good, and
 * a new picture gets a new URL.
 */

export const AVATAR_MAX_BYTES = 512 * 1024;
const TYPES: Record<string, (b: Uint8Array) => boolean> = {
  "image/webp": (b) =>
    b.length > 12 &&
    String.fromCharCode(...b.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...b.subarray(8, 12)) === "WEBP",
  "image/png": (b) =>
    b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  "image/jpeg": (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
};

export const avatarKey = (userId: string, key: string) => `avatars/${userId}/${key}`;
export const OWN_AVATAR = /^\/api\/avatars\/([0-9A-Za-z]{1,40})\/([0-9a-f]{16,64})$/;

export const canSetAvatar = (user: Pick<SessionUser, "discordId">): boolean =>
  !hasDiscordAccount(user.discordId);

/** Checks what was sent is a small picture of a kind browsers draw; returns its media type. */
export function checkAvatar(bytes: Uint8Array, declared: string | null): string {
  if (!bytes.length) throw badRequest("Pick a picture");
  if (bytes.length > AVATAR_MAX_BYTES) throw badRequest("That picture is too large");
  const type = (declared ?? "").split(";")[0]!.trim().toLowerCase();
  const matches = TYPES[type];
  if (!matches || !matches(bytes)) throw badRequest("Use a PNG, JPEG or WebP picture");
  return type;
}

async function hashOf(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest).slice(0, 12)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function removeStored(url: string | null, keep?: string): Promise<void> {
  const match = url ? OWN_AVATAR.exec(url) : null;
  if (!match) return;
  const key = avatarKey(match[1]!, match[2]!);
  if (key !== keep)
    await env()
      .FILES.delete(key)
      .catch(() => undefined);
}

export async function setAvatar(user: SessionUser, bytes: Uint8Array, declared: string | null) {
  if (!canSetAvatar(user)) throw forbidden("Your picture comes from Discord");
  const type = checkAvatar(bytes, declared);
  const hash = await hashOf(bytes);
  const key = avatarKey(user.id, hash);
  await env().FILES.put(key, bytes, {
    httpMetadata: { contentType: type, cacheControl: "private, max-age=31536000, immutable" },
  });
  const url = `/api/avatars/${user.id}/${hash}`;
  const before = await db().query.users.findFirst({ where: eq(users.id, user.id) });
  await db()
    .update(users)
    .set({ avatarUrl: url, updatedAt: nowIso() })
    .where(eq(users.id, user.id));
  await removeStored(before?.avatarUrl ?? null, key);
  await refreshUserSessions(user.id);
  return url;
}

export async function clearAvatar(user: SessionUser): Promise<void> {
  if (!canSetAvatar(user)) throw forbidden("Your picture comes from Discord");
  const before = await db().query.users.findFirst({ where: eq(users.id, user.id) });
  await db()
    .update(users)
    .set({ avatarUrl: null, updatedAt: nowIso() })
    .where(eq(users.id, user.id));
  await removeStored(before?.avatarUrl ?? null);
  await refreshUserSessions(user.id);
}
