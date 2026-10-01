import { Discord } from "arctic";
import { env } from "../cf";

export type DiscordUser = {
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
  email: string | null;
};

export type DiscordMember = {
  roles: string[];
  nick: string | null;
  joined_at: string;
};

export function discordClient(origin?: string): Discord {
  const e = env();
  return new Discord(
    e.DISCORD_CLIENT_ID ?? "",
    e.DISCORD_CLIENT_SECRET ?? "",
    `${(origin ?? e.APP_URL).replace(/\/+$/, "")}/auth/discord/callback`,
  );
}

export const avatarUrl = (u: DiscordUser): string =>
  u.avatar
    ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.${u.avatar.startsWith("a_") ? "gif" : "png"}?size=256`
    : `https://cdn.discordapp.com/embed/avatars/${(BigInt(u.id) >> 22n) % 6n}.png`;

async function discordFetch<T>(path: string, token: string, bot = false): Promise<T | null> {
  const res = await fetch(`https://discord.com/api/v10${path}`, {
    headers: { authorization: `${bot ? "Bot" : "Bearer"} ${token}` },
  });
  if (!res.ok) return null;
  return (await res.json()) as T;
}

export type DiscordUserGuild = {
  id: string;
  name: string;
  icon: string | null;
  owner: boolean;
  permissions: string;
};

export type DiscordGuild = { id: string; name: string; icon: string | null; owner_id: string };

export type DiscordGuildMember = DiscordMember & { user?: { id: string } };

export type DiscordRole = {
  id: string;
  name: string;
  color: number;
  position: number;
  permissions: string;
};

export const fetchUserGuilds = (accessToken: string) =>
  discordFetch<DiscordUserGuild[]>("/users/@me/guilds?limit=200", accessToken);

export async function fetchGuildAsBot(guildId: string): Promise<DiscordGuild | null> {
  const token = env().DISCORD_BOT_TOKEN;
  if (!token) return null;
  return discordFetch<DiscordGuild>(`/guilds/${guildId}`, token, true);
}

export async function listGuildMembersAsBot(
  guildId: string,
  after = "0",
  limit = 1000,
): Promise<DiscordGuildMember[] | null> {
  const token = env().DISCORD_BOT_TOKEN;
  if (!token) return null;
  return discordFetch<DiscordGuildMember[]>(
    `/guilds/${guildId}/members?limit=${limit}&after=${after}`,
    token,
    true,
  );
}

export const guildIconUrl = (guild: { id: string; icon: string | null }): string | null =>
  guild.icon ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png?size=128` : null;

export const fetchDiscordUser = (accessToken: string) =>
  discordFetch<DiscordUser>("/users/@me", accessToken);

export const fetchGuildMember = (accessToken: string, guildId: string) =>
  discordFetch<DiscordMember>(`/users/@me/guilds/${guildId}/member`, accessToken);

export async function fetchGuildMemberAsBot(
  guildId: string,
  discordUserId: string,
): Promise<DiscordMember | null> {
  const token = env().DISCORD_BOT_TOKEN;
  if (!token) return null;
  return discordFetch<DiscordMember>(`/guilds/${guildId}/members/${discordUserId}`, token, true);
}

export async function fetchGuildRoles(guildId: string): Promise<DiscordRole[]> {
  const token = env().DISCORD_BOT_TOKEN;
  if (!token || !guildId) return [];
  return (await discordFetch<DiscordRole[]>(`/guilds/${guildId}/roles`, token, true)) ?? [];
}

export const workspaceWebhookUrl = (ws: {
  discordWebhookUrl: string | null;
  isDefault: number;
}): string | null =>
  ws.discordWebhookUrl ?? (ws.isDefault ? (env().DISCORD_WEBHOOK_URL ?? null) : null);

export async function sendDiscordWebhook(
  webhookUrl: string | null,
  content: string,
  embeds?: unknown[],
): Promise<boolean> {
  const url = webhookUrl;
  if (!url) return false;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content, embeds, allowed_mentions: { parse: [] } }),
  });
  return res.ok;
}

export const hasDiscordAccount = (discordUserId: string | null | undefined): boolean =>
  !!discordUserId && !discordUserId.startsWith("local:");

export async function sendDiscordDm(discordUserId: string, content: string): Promise<boolean> {
  const token = env().DISCORD_BOT_TOKEN;
  if (!token || !hasDiscordAccount(discordUserId)) return false;
  const channelRes = await fetch("https://discord.com/api/v10/users/@me/channels", {
    method: "POST",
    headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ recipient_id: discordUserId }),
  });
  if (!channelRes.ok) return false;
  const channel = (await channelRes.json()) as { id: string };
  const res = await fetch(`https://discord.com/api/v10/channels/${channel.id}/messages`, {
    method: "POST",
    headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
  });
  return res.ok;
}
