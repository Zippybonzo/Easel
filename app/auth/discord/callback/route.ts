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
import {
  avatarUrl,
  discordClient,
  fetchDiscordUser,
  fetchGuildMember,
} from "@/server/auth/discord";
import { resolveWorkspaceRole, syncTeamspaceMembershipFromRoles } from "@/server/auth/roles";
import { createSession } from "@/server/auth/session";
import { env } from "@/server/cf";
import { db } from "@/server/db/client";
import { recordActivity } from "@/server/db/queries/activity";
import { getWorkspace } from "@/server/db/queries/workspace";
import { users } from "@/server/db/schema";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";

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

  if (!code || !state || !storedState || state !== storedState || !verifier)
    return Response.redirect(`${env().APP_URL}/login?error=state`, 302);

  let accessToken: string;
  try {
    const tokens = await discordClient().validateAuthorizationCode(code, verifier);
    accessToken = tokens.accessToken();
  } catch {
    return Response.redirect(`${env().APP_URL}/login?error=token`, 302);
  }

  const discordUser = await fetchDiscordUser(accessToken);
  if (!discordUser) return Response.redirect(`${env().APP_URL}/login?error=profile`, 302);

  const guildId = env().WORKSPACE_DISCORD_GUILD_ID;
  const member = await fetchGuildMember(accessToken, guildId);
  if (!member) return Response.redirect(`${env().APP_URL}/login?error=guild`, 302);

  await getWorkspace();
  const existing = await db().query.users.findFirst({
    where: eq(users.discordId, discordUser.id),
  });
  const now = nowIso();
  const memberCount = (await db().select({ id: users.id }).from(users)).length;
  const roles = member.roles ?? [];

  if (memberCount !== 0) {
    const { db: dbClient } = await import("@/server/db/client");
    const { discordRoleMappings } = await import("@/server/db/schema");
    const allMappings = await dbClient().select().from(discordRoleMappings);
    if (allMappings.length > 0) {
      const hasRequiredRole = roles.some((r) => allMappings.some((m) => m.discordRoleId === r));
      if (!hasRequiredRole) {
        return Response.redirect(`${env().APP_URL}/login?error=role`, 302);
      }
    }
  }

  const mappedRole = await resolveWorkspaceRole(roles, memberCount === 0 ? "owner" : "member");

  const userId = existing?.id ?? newId();
  if (existing) {
    await db()
      .update(users)
      .set({
        username: discordUser.username,
        globalName: discordUser.global_name,
        avatarUrl: avatarUrl(discordUser),
        email: discordUser.email,
        discordRolesJson: roles,
        role: existing.role === "owner" ? "owner" : mappedRole,
        disabled: 0,
        updatedAt: now,
      })
      .where(eq(users.id, existing.id));
  } else {
    await db()
      .insert(users)
      .values({
        id: userId,
        discordId: discordUser.id,
        username: discordUser.username,
        globalName: discordUser.global_name,
        avatarUrl: avatarUrl(discordUser),
        email: discordUser.email,
        role: memberCount === 0 ? "owner" : mappedRole,
        discordRolesJson: roles,
        color: colorForUser(userId),
        lastSeenAt: now,
        disabled: 0,
        createdAt: now,
        updatedAt: now,
      });
    await recordActivity({
      actorId: userId,
      kind: "member.joined",
      payload: { username: discordUser.username },
    });
  }

  await syncTeamspaceMembershipFromRoles(userId, roles);

  const session = await createSession(userId, {
    ip: await clientIp(),
    ua: request.headers.get("user-agent"),
  });

  store.set(SESSION_COOKIE, session.id, {
    httpOnly: true,
    secure: url.protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });

  return Response.redirect(`${env().APP_URL}${redirect ?? "/"}`, 302);
}
