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

export function discordClient(): Discord {
  const e = env();
  return new Discord(
    e.DISCORD_CLIENT_ID ?? "",
    e.DISCORD_CLIENT_SECRET ?? "",
    `${e.APP_URL}/auth/discord/callback`,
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

export async function fetchGuildRoles(
  guildId: string,
): Promise<{ id: string; name: string; color: number; position: number }[]> {
  const token = env().DISCORD_BOT_TOKEN;
  if (!token) return [];
  return (
    (await discordFetch<{ id: string; name: string; color: number; position: number }[]>(
      `/guilds/${guildId}/roles`,
      token,
      true,
    )) ?? []
  );
}

export async function sendDiscordWebhook(content: string, embeds?: unknown[]): Promise<boolean> {
  const url = env().DISCORD_WEBHOOK_URL;
  if (!url) return false;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content, embeds, allowed_mentions: { parse: [] } }),
  });
  return res.ok;
}

export async function sendDiscordDm(discordUserId: string, content: string): Promise<boolean> {
  const token = env().DISCORD_BOT_TOKEN;
  if (!token) return false;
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
