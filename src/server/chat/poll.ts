import type { ChatMessagesPage } from "@/lib/chat/types";
import { raw } from "../db/client";
import { presenceStub } from "../durable-objects/client";
import { type ChatCtx, requireRoom } from "./access";
import { listMessages } from "./messages";
import { later, roomChannel } from "./realtime";

/** Matches the TTL `roomListeners` reads http_presence with (src/server/collab/publish.ts). */
const HTTP_PRESENCE_TTL_MS = 150_000;

/**
 * One heartbeat from a browser that can't hold a WebSocket. Records that it is in the room
 * (`http_presence`, scope `chat:<roomId>`), and answers with how many other people are here and
 * whatever was written after `after`. One D1 batch, plus a page read only when there is news.
 */
export async function pollRoom(
  ctx: ChatCtx,
  roomId: string,
  input: { client: number; after: number; leave?: boolean; announce?: boolean },
): Promise<{ others: number; lastSeq: number; page: ChatMessagesPage | null }> {
  const { room } = await requireRoom(ctx, roomId);
  const scope = roomChannel(room.id);
  // Show up in workspace presence, so people with sockets see you here and connect to the room
  // (which in turn speeds these polls up). Only on arriving, about once a minute, and leaving.
  if (input.announce || input.leave) later(announceVisit(ctx, room.workspace_id, room.id, input));
  const now = Date.now();
  const db = raw();
  const statements: D1PreparedStatement[] = input.leave
    ? [
        db
          .prepare("DELETE FROM http_presence WHERE scope = ? AND client_id = ?")
          .bind(scope, input.client),
      ]
    : [
        db
          .prepare(
            "INSERT INTO http_presence (scope, client_id, user_id, seen_at) VALUES (?, ?, ?, ?) ON CONFLICT (scope, client_id) DO UPDATE SET user_id = excluded.user_id, seen_at = excluded.seen_at",
          )
          .bind(scope, input.client, ctx.user.id, now),
        db
          .prepare("DELETE FROM http_presence WHERE scope = ? AND seen_at < ?")
          .bind(scope, now - HTTP_PRESENCE_TTL_MS * 4),
      ];
  statements.push(
    db
      .prepare(
        `SELECT (SELECT 1 FROM room_occupancy WHERE room_id = ?) AS ws,
           (SELECT COUNT(DISTINCT user_id) FROM http_presence WHERE scope = ? AND user_id != ? AND seen_at > ?) AS http,
           (SELECT last_seq FROM chat_rooms WHERE id = ?) AS last_seq`,
      )
      .bind(scope, scope, ctx.user.id, now - HTTP_PRESENCE_TTL_MS, room.id),
  );
  const results = await db.batch(statements);
  const row = (results.at(-1)?.results?.[0] ?? {}) as {
    ws?: number | null;
    http?: number | null;
    last_seq?: number | null;
  };
  const lastSeq = row.last_seq ?? room.last_seq;
  const page =
    !input.leave && lastSeq > input.after
      ? await listMessages(ctx, room.id, { after: input.after })
      : null;
  return { others: (row.ws ? 1 : 0) + (row.http ?? 0), lastSeq, page };
}

async function announceVisit(
  ctx: ChatCtx,
  workspaceId: string,
  roomId: string,
  input: { client: number; leave?: boolean },
): Promise<void> {
  try {
    const user = ctx.user;
    await presenceStub(workspaceId).fetch("https://do/visit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        key: `${user.id}:${input.client}`,
        leave: !!input.leave,
        pageId: `chat:${roomId}`,
        user: {
          userId: user.id,
          name: user.globalName || user.username,
          avatarUrl: user.avatarUrl ?? null,
          color: user.color,
        },
      }),
    });
  } catch (e) {
    console.error("chat poll presence failed", (e as Error)?.message);
  }
}
