import { badRequest, forbidden, notFound } from "@/lib/errors";
import {
  AVAILABILITIES,
  AVATAR_MAX_BYTES,
  type Availability,
  BANNER_MAX_BYTES,
  BIO_MAX,
  EMPTY_LAYER,
  type MyProfile,
  PROFILE_IMAGE_TYPES,
  PRONOUNS_MAX,
  type PersonStatus,
  type ProfileCard,
  type ProfileLayer,
  STATUS_TEXT_MAX,
  cleanText,
  isStatusEmoji,
  liveStatus,
  normaliseHex,
} from "@/lib/profile";
import { nowIso } from "@/lib/time";
import { hasDiscordAccount } from "../auth/discord";
import type { SessionUser } from "../auth/session";
import { all, first, raw } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { deleteFile } from "../files";

/**
 * Profiles (drizzle/0045). Two layers per person: the default row (`workspace_id = ''`) and one
 * row per workspace that overrides it. What others see is the two merged, field by field.
 */

type Row = {
  workspace_id: string;
  user_id: string;
  status_emoji: string | null;
  status_text: string | null;
  status_expires_at: string | null;
  availability: string;
  bio: string | null;
  pronouns: string | null;
  accent: string | null;
  accent2: string | null;
  avatar_file_id: string | null;
  banner_file_id: string | null;
};

const COLUMNS =
  "workspace_id, user_id, status_emoji, status_text, status_expires_at, availability, bio, pronouns, accent, accent2, avatar_file_id, banner_file_id";

export type Resolved = {
  status: PersonStatus | null;
  accent: string | null;
  accent2: string | null;
  avatarFileId: string | null;
  bannerFileId: string | null;
  bio: string | null;
  pronouns: string | null;
};

/** Where a profile picture or banner is served from; checked against the viewer's workspaces. */
export const mediaUrl = (fileId: string): string => `/api/profile-media/${fileId}`;

const layerOf = (row: Row | undefined): ProfileLayer =>
  row
    ? {
        bio: row.bio,
        pronouns: row.pronouns,
        accent: row.accent,
        accent2: row.accent2,
        avatarFileId: row.avatar_file_id,
        bannerFileId: row.banner_file_id,
      }
    : { ...EMPTY_LAYER };

function merge(base: Row | undefined, own: Row | undefined, now = Date.now()): Resolved {
  const b = layerOf(base);
  const w = layerOf(own);
  // A workspace that sets only one of the two colours uses it for both, not half of the default.
  const colours = w.accent ? [w.accent, w.accent2] : [b.accent, b.accent2];
  return {
    status: base
      ? liveStatus(
          {
            emoji: base.status_emoji,
            text: base.status_text,
            until: base.status_expires_at,
            mode: base.availability,
          },
          now,
        )
      : null,
    accent: colours[0] ?? null,
    accent2: colours[1] ?? colours[0] ?? null,
    avatarFileId: w.avatarFileId,
    bannerFileId: w.bannerFileId,
    bio: w.bio ?? b.bio,
    pronouns: w.pronouns ?? b.pronouns,
  };
}

async function rowsFor(workspaceId: string, userIds: string[]): Promise<Row[]> {
  const out: Row[] = [];
  for (const part of chunked([...new Set(userIds)].filter(Boolean), 80))
    out.push(
      ...(await all<Row>(
        `SELECT ${COLUMNS} FROM user_profiles
          WHERE workspace_id IN ('', ?) AND user_id IN (${placeholders(part)})`,
        [workspaceId, ...part],
      )),
    );
  return out;
}

/** The merged profile of each person, as seen in this workspace. People with none are left out. */
export async function resolvedProfiles(
  workspaceId: string,
  userIds: string[],
): Promise<Map<string, Resolved>> {
  const byUser = new Map<string, { base?: Row; own?: Row }>();
  for (const row of await rowsFor(workspaceId, userIds)) {
    const entry = byUser.get(row.user_id) ?? {};
    if (row.workspace_id === "") entry.base = row;
    else entry.own = row;
    byUser.set(row.user_id, entry);
  }
  const out = new Map<string, Resolved>();
  for (const [id, { base, own }] of byUser) out.set(id, merge(base, own));
  return out;
}

type Personish = {
  id: string;
  avatarUrl: string | null;
  status?: PersonStatus | null;
  accent?: string | null;
  accent2?: string | null;
};

/** Lays each person's profile over what chat knows of them: their picture here, status, colours. */
export async function withProfiles<T extends Personish>(
  workspaceId: string,
  people: T[],
): Promise<T[]> {
  if (!people.length) return people;
  const profiles = await resolvedProfiles(
    workspaceId,
    people.map((p) => p.id),
  );
  return people.map((p) => {
    const r = profiles.get(p.id);
    if (!r) return p;
    return {
      ...p,
      avatarUrl: r.avatarFileId ? mediaUrl(r.avatarFileId) : p.avatarUrl,
      status: r.status,
      accent: r.accent,
      accent2: r.accent2,
    };
  });
}

type UserRow = {
  id: string;
  username: string;
  global_name: string | null;
  avatar_url: string | null;
  color: string;
};

async function memberRow(workspaceId: string, userId: string) {
  return first<UserRow & { role: string; joined_at: string | null }>(
    `SELECT u.id, u.username, u.global_name, u.avatar_url, u.color, m.role, m.joined_at
       FROM workspace_members m JOIN users u ON u.id = m.user_id
      WHERE m.workspace_id = ? AND m.user_id = ? AND m.status = 'active'`,
    [workspaceId, userId],
  );
}

function cardOf(user: UserRow & { role: string; joined_at: string | null }, r: Resolved) {
  const card: ProfileCard = {
    id: user.id,
    name: user.global_name || user.username,
    username: user.username,
    avatarUrl: r.avatarFileId ? mediaUrl(r.avatarFileId) : user.avatar_url,
    color: user.color,
    status: r.status,
    accent: r.accent,
    accent2: r.accent2,
    bannerUrl: r.bannerFileId ? mediaUrl(r.bannerFileId) : null,
    bio: r.bio,
    pronouns: r.pronouns,
    role: user.role,
    memberSince: user.joined_at,
  };
  return card;
}

const NO_PROFILE: Resolved = {
  status: null,
  accent: null,
  accent2: null,
  avatarFileId: null,
  bannerFileId: null,
  bio: null,
  pronouns: null,
};

/** Someone's profile card, for a fellow member of the workspace. */
export async function profileCard(workspaceId: string, userId: string): Promise<ProfileCard> {
  const user = await memberRow(workspaceId, userId);
  if (!user) throw notFound("They’re not in this workspace");
  const resolved = (await resolvedProfiles(workspaceId, [userId])).get(userId) ?? NO_PROFILE;
  return cardOf(user, resolved);
}

/** Your own profile: both layers to edit, and the card others see. */
export async function myProfile(user: SessionUser, workspaceId: string): Promise<MyProfile> {
  const rows = await rowsFor(workspaceId, [user.id]);
  const base = rows.find((r) => r.workspace_id === "");
  const own = rows.find((r) => r.workspace_id !== "");
  const member = await memberRow(workspaceId, user.id);
  if (!member) throw notFound("You’re not in this workspace");
  return {
    status: merge(base, own).status,
    base: layerOf(base),
    workspace: layerOf(own),
    card: cardOf(member, merge(base, own)),
    fromDiscord: hasDiscordAccount(user.discordId),
  };
}

// ---------------------------------------------------------------------------------------------
// Writing

async function upsert(
  workspaceId: string,
  userId: string,
  fields: Record<string, string | null>,
): Promise<void> {
  const names = Object.keys(fields);
  if (!names.length) return;
  const now = nowIso();
  const updates = [...names, "updated_at"].map((n) => `${n} = excluded.${n}`).join(", ");
  await raw()
    .prepare(
      `INSERT INTO user_profiles (workspace_id, user_id, ${names.join(", ")}, created_at, updated_at)
       VALUES (?, ?, ${names.map(() => "?").join(", ")}, ?, ?)
       ON CONFLICT (workspace_id, user_id) DO UPDATE SET ${updates}`,
    )
    .bind(workspaceId, userId, ...names.map((n) => fields[n] ?? null), now, now)
    .run();
}

export type StatusInput = {
  emoji?: string | null;
  text?: string | null;
  /** ISO time it clears, or null to stay. Must be ahead of now. */
  expiresAt?: string | null;
  mode?: Availability;
};

const MAX_STATUS_DAYS = 400;

/** Sets your status (everywhere). Nothing to show clears it. */
export async function setStatus(userId: string, input: StatusInput): Promise<PersonStatus | null> {
  const emoji = input.emoji ? input.emoji.trim() : null;
  if (emoji && !isStatusEmoji(emoji)) throw badRequest("Pick one emoji for your status");
  const text = cleanText(input.text, STATUS_TEXT_MAX);
  const mode = input.mode ?? "auto";
  if (!(AVAILABILITIES as readonly string[]).includes(mode))
    throw badRequest("That isn’t a way to show up");
  let expiresAt: string | null = null;
  if (input.expiresAt) {
    const at = Date.parse(input.expiresAt);
    if (!Number.isFinite(at)) throw badRequest("That isn’t a time");
    if (at <= Date.now()) throw badRequest("Pick a time that hasn’t happened yet");
    if (at > Date.now() + MAX_STATUS_DAYS * 86_400_000)
      throw badRequest("A status can’t last that long");
    expiresAt = new Date(at).toISOString();
  }
  const empty = !emoji && !text && mode === "auto";
  await upsert("", userId, {
    status_emoji: empty ? null : emoji,
    status_text: empty ? null : text,
    status_expires_at: empty ? null : expiresAt,
    availability: empty ? "auto" : mode,
  });
  return empty ? null : liveStatus({ emoji, text, until: expiresAt, mode }, Date.now());
}

export type ProfileInput = {
  scope: "base" | "workspace";
  bio?: string | null;
  pronouns?: string | null;
  accent?: string | null;
  accent2?: string | null;
  avatarFileId?: string | null;
  bannerFileId?: string | null;
};

const IMAGE_TYPES = new Set<string>(PROFILE_IMAGE_TYPES);

/** An upload of yours in this workspace, small enough and the right kind to wear as a picture. */
async function checkMedia(
  userId: string,
  workspaceId: string,
  fileId: string,
  maxBytes: number,
  label: string,
): Promise<void> {
  const file = await first<{
    uploaded_by: string | null;
    workspace_id: string | null;
    mime: string;
    size: number;
    status: string;
    kind: string;
  }>("SELECT uploaded_by, workspace_id, mime, size, status, kind FROM files WHERE id = ?", [
    fileId,
  ]);
  if (
    !file ||
    file.uploaded_by !== userId ||
    file.workspace_id !== workspaceId ||
    file.kind !== "upload"
  )
    throw notFound("File not found");
  if (file.status !== "ready") throw badRequest("That upload hasn’t finished");
  if (!IMAGE_TYPES.has((file.mime.split(";")[0] ?? "").trim().toLowerCase()))
    throw badRequest(`Use a PNG, JPEG, WebP or GIF for your ${label}`);
  if (file.size > maxBytes)
    throw badRequest(`Your ${label} must be under ${Math.round(maxBytes / 1024 / 1024)} MB`);
}

/**
 * Deletes an upload that was only in use as a picture or backdrop, so changing one gives its
 * storage back. A file still used anywhere else (the same picture in a page, say, which uploads
 * share by content) is left alone.
 */
export async function releaseMedia(workspaceId: string, fileId: string): Promise<void> {
  const used = await first<{ n: number }>(
    `SELECT (SELECT COUNT(*) FROM user_profiles WHERE avatar_file_id = ?1 OR banner_file_id = ?1)
          + (SELECT COUNT(*) FROM chat_members WHERE background_json LIKE '%' || ?1 || '%')
          + (SELECT COUNT(*) FROM chat_rooms WHERE background_json LIKE '%' || ?1 || '%')
          + (SELECT COUNT(*) FROM file_refs WHERE file_id = ?1)
          + (SELECT COUNT(*) FROM chat_files WHERE file_id = ?1)
          + (SELECT COUNT(*) FROM workspace WHERE icon_file_id = ?1)
          + (SELECT COUNT(*) FROM workspace_emoji WHERE file_id = ?1)
          + (SELECT COUNT(*) FROM workspace_stickers WHERE file_id = ?1) AS n`,
    [fileId],
  ).catch(() => ({ n: 1 }));
  if (used && used.n > 0) return;
  const file = await first<{ workspace_id: string | null }>(
    "SELECT workspace_id FROM files WHERE id = ?",
    [fileId],
  );
  if (file?.workspace_id !== workspaceId) return;
  await deleteFile(fileId).catch(() => undefined);
}

export async function updateProfile(
  user: SessionUser,
  workspaceId: string,
  input: ProfileInput,
): Promise<void> {
  const scope = input.scope === "base" ? "" : workspaceId;
  const fields: Record<string, string | null> = {};
  if (input.bio !== undefined) fields.bio = cleanText(input.bio, BIO_MAX);
  if (input.pronouns !== undefined)
    fields.pronouns = cleanText(input.pronouns, PRONOUNS_MAX)?.replace(/\s+/g, " ") ?? null;
  for (const key of ["accent", "accent2"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (value === null) fields[key] = null;
    else {
      const hex = normaliseHex(value);
      if (!hex) throw badRequest("Use a colour like #7c5cff");
      fields[key] = hex;
    }
  }
  if (fields.accent === null && input.accent2 === undefined) fields.accent2 = null;
  if (fields.accent2 && !("accent" in fields)) {
    const have = (await rowsFor(workspaceId, [user.id])).find((r) => r.workspace_id === scope);
    if (!have?.accent) throw badRequest("Pick your main colour first");
  }

  const replaced: string[] = [];
  const media = [
    ["avatarFileId", "avatar_file_id", AVATAR_MAX_BYTES, "picture"],
    ["bannerFileId", "banner_file_id", BANNER_MAX_BYTES, "banner"],
  ] as const;
  const before = (await rowsFor(workspaceId, [user.id])).find((r) => r.workspace_id === scope);
  for (const [key, column, max, label] of media) {
    const value = input[key];
    if (value === undefined) continue;
    if (scope === "") throw forbidden("Pictures and banners are set per workspace");
    if (value !== null) await checkMedia(user.id, workspaceId, value, max, label);
    fields[column] = value;
    const old = before?.[column];
    if (old && old !== value) replaced.push(old);
  }
  await upsert(scope, user.id, fields);
  for (const id of replaced) await releaseMedia(workspaceId, id);
}

/** Whether `viewer` may see this profile file: it is in use on a profile in a workspace they're in. */
export async function profileMediaFor(
  fileId: string,
  viewerId: string,
): Promise<{ key: string; mime: string } | null> {
  const row = await first<{ r2_key: string; mime: string; workspace_id: string }>(
    `SELECT f.r2_key, f.mime, f.workspace_id
       FROM files f
       JOIN user_profiles p ON p.workspace_id = f.workspace_id AND (p.avatar_file_id = f.id OR p.banner_file_id = f.id)
       JOIN workspace_members m ON m.workspace_id = f.workspace_id AND m.user_id = ? AND m.status = 'active'
      WHERE f.id = ? AND f.status = 'ready' AND f.kind = 'upload' LIMIT 1`,
    [viewerId, fileId],
  );
  if (!row || !row.r2_key.startsWith(`ws/${row.workspace_id}/`)) return null;
  const mime = (row.mime.split(";")[0] ?? "").trim().toLowerCase();
  return IMAGE_TYPES.has(mime) ? { key: row.r2_key, mime } : null;
}
