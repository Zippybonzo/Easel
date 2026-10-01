import { getAuth } from "@/server/auth/current-user";
import { hasDiscordAccount } from "@/server/auth/discord";
import { env } from "@/server/cf";
import { botInGuild, botInviteUrl } from "@/server/tenancy/bot";
import { tenancyEnabled } from "@/server/tenancy/flags";
import {
  listUserRequests,
  readManagedGuilds,
  workspacesForGuildIds,
} from "@/server/tenancy/requests";
import { listUserWorkspaces } from "@/server/tenancy/workspaces";
import { Welcome, type WelcomeGuild } from "@/ui/onboarding/welcome";
import { redirect } from "next/navigation";

export const metadata = { title: "Welcome" };

export default async function WelcomePage() {
  const auth = await getAuth();
  if (!auth) redirect("/login?redirect=/welcome");
  const enabled = tenancyEnabled();
  const discord = hasDiscordAccount(auth.user.discordId);
  const memberships = await listUserWorkspaces(auth.user.id);

  let guilds: WelcomeGuild[] | null = null;
  let requests: Awaited<ReturnType<typeof listUserRequests>> = [];
  if (enabled) {
    const [managed, mine] = await Promise.all([
      discord ? readManagedGuilds(auth.user.id) : Promise.resolve(null),
      listUserRequests(auth.user.id),
    ]);
    requests = mine;
    if (managed) {
      const existing = await workspacesForGuildIds(managed.map((g) => g.id));
      const byGuild = new Map(existing.map((w) => [w.discord_guild_id, w]));
      const clientId = env().DISCORD_CLIENT_ID;
      guilds = await Promise.all(
        managed.map(async (g) => {
          const ws = byGuild.get(g.id);
          const member = ws
            ? memberships.some((m) => m.workspace.id === ws.id && m.membership.status === "active")
            : false;
          const present = ws ? true : await botInGuild(g.id);
          return {
            id: g.id,
            name: g.name,
            icon: g.icon,
            state: ws ? "has_workspace" : present ? "ready" : "needs_bot",
            workspaceSlug: ws?.slug ?? null,
            isMember: member,
            botUrl: botInviteUrl(clientId, g.id),
          } satisfies WelcomeGuild;
        }),
      );
    }
  }

  return (
    <Welcome
      name={auth.user.globalName || auth.user.username}
      enabled={enabled}
      discord={discord}
      workspaces={memberships.map((m) => ({
        id: m.workspace.id,
        slug: m.workspace.slug,
        name: m.workspace.name,
        iconFileId: m.workspace.iconFileId,
        guildIcon: m.workspace.discordGuildIcon,
        status: m.workspace.status,
        role: m.membership.role,
        membershipStatus: m.membership.status,
        membershipReason: m.membership.statusReason,
      }))}
      guilds={guilds}
      requests={requests.map((r) => ({
        id: r.id,
        guildName: r.guildName,
        name: r.requestedName,
        slug: r.requestedSlug,
        status: r.status,
        reviewNote: r.reviewNote,
        createdAt: r.createdAt,
      }))}
    />
  );
}
