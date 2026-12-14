import { json, parseBody, parseQuery, route } from "@/server/api/handler";
import { listWhispers } from "@/server/chat/automations";
import { requireChat } from "@/server/chat/context";
import { listMessages, postMessage } from "@/server/chat/messages";
import { z } from "zod";

const page = z.object({
  before: z.coerce.number().int().min(0).optional(),
  after: z.coerce.number().int().min(0).optional(),
  around: z
    .string()
    .regex(/^[0-9A-HJKMNP-TV-Z]{26}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const GET = route(async (request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  const opts = parseQuery(request, page);
  const result = await listMessages(ctx, roomId, opts);
  // Opening a room also brings the private answers automations have given this person lately.
  const opening = opts.before === undefined && opts.after === undefined && !opts.around;
  const whispers = opening ? await listWhispers(ctx, roomId) : undefined;
  return json(whispers ? { ...result, whispers } : result, {
    headers: { "cache-control": "no-store" },
  });
});

export const POST = route(async (request, { params }) => {
  const { roomId } = await params;
  const ctx = await requireChat();
  const body = await parseBody(
    request,
    z.object({
      body: z.string().min(1).max(5000),
      replyTo: z
        .string()
        .regex(/^[0-9A-HJKMNP-TV-Z]{26}$/)
        .nullish(),
      id: z
        .string()
        .regex(/^[0-9A-HJKMNP-TV-Z]{26}$/)
        .nullish(),
      ping: z.boolean().optional(),
    }),
  );
  return json(await postMessage(ctx, roomId, body));
});
