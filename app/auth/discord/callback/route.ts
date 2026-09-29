import { colorForUser } from "@/lib/colors";
import { newId } from "@/lib/ids";
import { nowIso } from "@/lib/time";
import { clientIp } from "@/server/api/handler";
import {
  OAUTH_REDIRECT_COOKIE,
  OAUTH_STATE_COOKIE,
  OAUTH_VERIFIER_COOKIE,
  SESSION_COOKIE,
  SESSION_TTL_MS,
} from "@/server/auth/constants";
import { avatarUrl, discordClient, fetchDiscordUser, fetchUserGuilds } from "@/server/auth/discord";
import { createSession } from "@/server/auth/session";
import { env } from "@/server/cf";
import { all, db } from "@/server/db/client";
import { chunked, placeholders } from "@/server/db/in-list";
import { users } from "@/server/db/schema";
import { WORKSPACE_COOKIE } from "@/server/tenancy/context";
import { tenancyEnabled } from "@/server/tenancy/flags";
import { managedGuilds, managedGuildsKey, syncMembershipsAtLogin } from "@/server/tenancy/sync";
import {
  ensureDefaultWorkspace,
  invalidateUserWorkspaces,
  listUserWorkspaces,
} from "@/server/tenancy/workspaces";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";

const fail = (code: string) => Response.redirect(`${env().APP_URL}/login?error=${code}`, 302);

async function hasWorkspaceForGuilds(guildIds: string[]): Promise<boolean> {
  for (const slice of chunked(guildIds)) {
    const rows = await all<{ id: string }>(
      `SELECT id FROM workspace WHERE status <> 'deleted' AND discord_guild_id IN (${placeholders(slice)}) LIMIT 1`,
      slice,
    );
    if (rows.length) return true;
  }
  return false;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const store = await cookies();
  const storedState = store.get(OAUTH_STATE_COOKIE)?.value;
  const verifier = store.get(OAUTH_VERIFIER_COOKIE)?.value;
  const redirect = store.get(OAUTH_REDIRECT_COOKIE)?.value;

  store.delete(OAUTH_STATE_COOKIE);
  store.delete(OAUTH_VERIFIER_COOKIE);
  store.delete(OAUTH_REDIRECT_COOKIE);

  if (!code || !state || !storedState || state !== storedState || !verifier) return fail("state");

  let accessToken: string;
  try {
    const tokens = await discordClient().validateAuthorizationCode(code, verifier);
    accessToken = tokens.accessToken();
  } catch {
    return fail("token");
  }

  const [discordUser, guilds] = await Promise.all([
    fetchDiscordUser(accessToken),
    fetchUserGuilds(accessToken),
    ensureDefaultWorkspace(),
  ]);
  if (!discordUser) return fail("profile");
  if (!guilds) return fail("guilds");

  const existing = await db().query.users.findFirst({
    where: eq(users.discordId, discordUser.id),
  });
  if (existing?.bannedAt) return fail("banned");

  const followingInvite = !!redirect?.startsWith("/invite/");
  const open = tenancyEnabled() || followingInvite;
  if (!existing && !open && !(await hasWorkspaceForGuilds(guilds.map((g) => g.id))))
    return fail("guild");

  const now = nowIso();
  const userId = existing?.id ?? newId();
  if (existing)
    await db()
      .update(users)
      .set({
        username: discordUser.username,
        globalName: discordUser.global_name,
        avatarUrl: avatarUrl(discordUser),
        email: discordUser.email,
        lastSeenAt: now,
        updatedAt: now,
      })
      .where(eq(users.id, existing.id));
  else
    await db()
      .insert(users)
      .values({
        id: userId,
        discordId: discordUser.id,
        username: discordUser.username,
        globalName: discordUser.global_name,
        avatarUrl: avatarUrl(discordUser),
        email: discordUser.email,
        role: "member",
        discordRolesJson: [],
        color: colorForUser(userId),
        lastSeenAt: now,
        disabled: 0,
        createdAt: now,
        updatedAt: now,
      });

  await syncMembershipsAtLogin({ userId, accessToken, guilds });
  await env().SESSIONS.put(managedGuildsKey(userId), JSON.stringify(managedGuilds(guilds)), {
    expirationTtl: 86_400,
  });

  invalidateUserWorkspaces(userId);
  const memberships = await listUserWorkspaces(userId);
  const active = memberships.filter(
    (m) => m.membership.status === "active" && m.workspace.status === "active",
  );
  if (!active.length && !open) {
    const paused = memberships.find((m) => m.membership.statusReason === "no_mapped_role");
    return fail(paused ? "role" : "guild");
  }

  const session = await createSession(userId, {
    ip: await clientIp(),
    ua: request.headers.get("user-agent"),
  });

  const secure = url.protocol === "https:";
  store.set(SESSION_COOKIE, session.id, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
  const last = store.get(WORKSPACE_COOKIE)?.value;
  if (!active.some((m) => m.workspace.id === last) && active[0])
    store.set(WORKSPACE_COOKIE, active[0].workspace.id, {
      httpOnly: false,
      secure,
      sameSite: "lax",
      path: "/",
      maxAge: 365 * 86_400,
    });

  return Response.redirect(`${env().APP_URL}${redirect ?? "/"}`, 302);
}
