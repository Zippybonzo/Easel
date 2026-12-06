import { sendDiscordDm } from "../auth/discord";
import { env } from "../cf";
import { dmAllowed, getPrefs } from "../db/queries/notifications";
import { sessionUserById } from "../files";
import { enqueue } from "../queue/producer";
import { getMembership } from "../tenancy/workspaces";

export type DigestItem = {
  workspaceId: string;
  kind: string;
  pageId: string | null;
  snippet: string;
};

export const DIGEST_LIMIT = 20;

export const readDigest = (stored: unknown): DigestItem[] =>
  Array.isArray(stored)
    ? stored.filter(
        (item): item is DigestItem =>
          !!item &&
          typeof item === "object" &&
          typeof (item as DigestItem).workspaceId === "string",
      )
    : [];

export async function queueDiscordDm(input: {
  userId: string;
  workspaceId: string;
  kind: string;
  pageId?: string | null;
  snippet?: string;
}): Promise<boolean> {
  const prefs = await getPrefs(input.userId);
  if (!dmAllowed(prefs, input.kind)) return false;
  if ((await getMembership(input.workspaceId, input.userId))?.status !== "active") return false;

  const key = `digest:${input.userId}`;
  const pending = readDigest(await env().CACHE.get(key, "json"));
  const next = [
    ...pending,
    {
      workspaceId: input.workspaceId,
      kind: input.kind,
      pageId: input.pageId ?? null,
      snippet: (input.snippet ?? "").slice(0, 140),
    },
  ].slice(-DIGEST_LIMIT);

  await env().CACHE.put(key, JSON.stringify(next), { expirationTtl: 600 });
  if (!pending.length)
    await enqueue({ type: "notify", userId: input.userId, kind: "__flush", payload: {} }, 300);
  return true;
}

export async function sendScheduledDm(userId: string, content: string): Promise<boolean> {
  const prefs = await getPrefs(userId);
  if (!prefs.discordDmEnabled || prefs.digest === "off") return false;
  const user = await sessionUserById(userId);
  if (!user) return false;
  return sendDiscordDm(user.discordId, content.slice(0, 2000));
}
