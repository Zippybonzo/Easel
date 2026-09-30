import { fetchGuildAsBot } from "../auth/discord";
import { localCached, localDelete } from "../cache/local";

const BOT_PRESENCE_TTL_MS = 60_000;

export function botInGuild(guildId: string): Promise<boolean> {
  return localCached(`bot:${guildId}`, BOT_PRESENCE_TTL_MS, async () => {
    return !!(await fetchGuildAsBot(guildId).catch(() => null));
  });
}

export function forgetBotPresence(guildId: string): void {
  localDelete(`bot:${guildId}`);
}

export const botInviteUrl = (clientId: string | undefined, guildId: string): string =>
  `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(clientId ?? "")}&scope=bot&permissions=0&guild_id=${encodeURIComponent(guildId)}&disable_guild_select=true`;
