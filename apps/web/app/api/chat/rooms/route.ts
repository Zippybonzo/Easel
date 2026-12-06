import { json, parseBody, parseQuery, route } from "@/server/api/handler";
import { requireChat } from "@/server/chat/context";
import { createChannel, createGroup, listRooms, openDm } from "@/server/chat/rooms";
import { z } from "zod";

const gates = {
  topic: z.string().max(250).nullish(),
  icon: z.string().max(200).nullish(),
  visibility: z.enum(["public", "private"]),
  minRole: z.enum(["member", "admin"]).optional(),
  teamspaceId: z.string().min(1).max(40).nullish(),
  teamspaceLevel: z.enum(["view", "comment", "edit", "full"]).nullish(),
  postPolicy: z.enum(["everyone", "admins"]).optional(),
  categoryId: z.string().min(1).max(40).nullish(),
};

/** The rooms this person is in, with unread counts: the sidebar and the chat screen's list. */
export const GET = route(async () => {
  const ctx = await requireChat();
  return json(await listRooms(ctx), { headers: { "cache-control": "no-store" } });
});

const create = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("channel"),
    name: z.string().min(1).max(80),
    ...gates,
    members: z.array(z.string().min(1).max(64)).max(200).optional(),
  }),
  z.object({
    kind: z.literal("group"),
    members: z.array(z.string().min(1).max(64)).min(1).max(20),
    name: z.string().max(80).nullish(),
  }),
  z.object({ kind: z.literal("dm"), userId: z.string().min(1).max(64) }),
]);

export const POST = route(async (request) => {
  const ctx = await requireChat();
  const body = await parseBody(request, create);
  const room =
    body.kind === "channel"
      ? await createChannel(ctx, body)
      : body.kind === "group"
        ? await createGroup(ctx, body)
        : await openDm(ctx, body.userId);
  return json({ room });
});
