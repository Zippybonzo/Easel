import { badRequest } from "@/lib/errors";
import { nowIso } from "@/lib/time";
import { env } from "../cf";
import { all, raw } from "../db/client";
import { chunked, placeholders } from "../db/in-list";
import { loadVapid, pushEndpointAllowed, sendPush } from "./web-push";

/**
 * Notifications that reach a browser with Easel closed. Only chat uses them: a message that
 * pings someone who has no live Easel tab (`chat_live`) is pushed to each browser they turned
 * notifications on in, unless the room is muted for them or they're on do not disturb. A live
 * tab shows its own notification, so nobody hears about a message twice.
 *
 * Costs nothing until someone pings someone who is away: then one D1 read, and one encrypted
 * request per browser, after the response (`waitUntil`).
 */

/** The public half of the VAPID key, for `pushManager.subscribe`. Null when push is off. */
export async function pushPublicKey(): Promise<string | null> {
  const jwk = env().VAPID_PRIVATE_KEY;
  if (!jwk) return null;
  try {
    return (await loadVapid(jwk)).publicKey;
  } catch (e) {
    console.error("push: bad VAPID key", (e as Error)?.message);
    return null;
  }
}

export async function saveSubscription(
  userId: string,
  input: { endpoint: string; p256dh: string; auth: string },
): Promise<void> {
  if (!pushEndpointAllowed(input.endpoint))
    throw badRequest("That isn’t a push service Easel knows");
  const now = nowIso();
  // An endpoint belongs to one browser: whoever subscribed it last owns it.
  await raw()
    .prepare(
      `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh,
         auth = excluded.auth, updated_at = excluded.updated_at`,
    )
    .bind(input.endpoint, userId, input.p256dh, input.auth, now, now)
    .run();
  // A runaway browser can't pile up subscriptions: keep each person's newest 20.
  await raw()
    .prepare(
      `DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint NOT IN
         (SELECT endpoint FROM push_subscriptions WHERE user_id = ? ORDER BY updated_at DESC LIMIT 20)`,
    )
    .bind(userId, userId)
    .run();
}

export async function dropSubscription(userId: string, endpoint: string): Promise<void> {
  await raw()
    .prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?")
    .bind(endpoint, userId)
    .run();
}

/** Every browser this person turned notifications on in (signing out everywhere, say). */
export async function dropAllSubscriptions(userId: string): Promise<void> {
  await raw().prepare("DELETE FROM push_subscriptions WHERE user_id = ?").bind(userId).run();
}

type Row = { endpoint: string; p256dh: string; auth: string; user_id: string; slug: string };

/**
 * Pushes a chat message to the people it pings who aren't in Easel right now. Never throws.
 */
export async function pushChatMessage(input: {
  workspaceId: string;
  roomId: string;
  messageId: string;
  /** Pinged members, without the writer. */
  users: string[];
  /** Who has Easel open (they get the page's own notification). */
  live: Set<string>;
  title: string;
  body: string;
}): Promise<void> {
  try {
    const jwk = env().VAPID_PRIVATE_KEY;
    const away = input.users.filter((id) => !input.live.has(id));
    if (!jwk || !away.length) return;
    const now = new Date().toISOString();
    const rows: Row[] = [];
    for (const part of chunked(away))
      rows.push(
        ...(await all<Row>(
          `SELECT s.endpoint, s.p256dh, s.auth, s.user_id, w.slug
             FROM push_subscriptions s
             JOIN chat_members m ON m.user_id = s.user_id AND m.room_id = ?
             JOIN workspace w ON w.id = ?
             LEFT JOIN notification_prefs p ON p.user_id = s.user_id
            WHERE s.user_id IN (${placeholders(part)})
              AND m.notify != 'none'
              AND (json_extract(p.prefs_json, '$.dndUntil') IS NULL
                   OR json_extract(p.prefs_json, '$.dndUntil') <= ?)
            LIMIT 200`,
          [input.roomId, input.workspaceId, ...part, now],
        )),
      );
    if (!rows.length) return;
    const vapid = await loadVapid(jwk);
    const subject = env().APP_URL?.startsWith("https://")
      ? env().APP_URL
      : "mailto:push@easel.invalid";
    const gone: string[] = [];
    await Promise.all(
      rows.map(async (row) => {
        const result = await sendPush({
          target: row,
          vapid,
          subject,
          // One waiting push per room per device: a busy DM doesn't queue up dozens.
          topic: `chat-${input.roomId}`,
          payload: {
            title: input.title,
            body: input.body,
            tag: `easel-chat:${input.roomId}`,
            url: `/w/${row.slug}/chat/${input.roomId}/${input.messageId}`,
          },
        });
        if (result === "gone") gone.push(row.endpoint);
      }),
    );
    for (const part of chunked(gone))
      await raw()
        .prepare(`DELETE FROM push_subscriptions WHERE endpoint IN (${placeholders(part)})`)
        .bind(...part)
        .run();
  } catch (e) {
    console.error("chat push failed", (e as Error)?.message);
  }
}
