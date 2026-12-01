import { json, parseBody, route } from "@/server/api/handler";
import { refineAutoLabel } from "@/server/mail/ai";
import { requireMail } from "@/server/mail/context";
import { z } from "zod";

/** POST: a first description from the name, or a rewrite from the member's ✓ / ✗ examples. */
export const POST = route(async (request) => {
  const ctx = await requireMail();
  const body = await parseBody(
    request,
    z.object({
      name: z.string().min(1).max(60),
      description: z.string().max(2000).default(""),
      feedback: z
        .array(z.object({ threadId: z.string().min(1).max(40), belongs: z.boolean() }))
        .max(40)
        .default([]),
      note: z.string().max(400).nullish(),
    }),
  );
  return json(
    await refineAutoLabel(ctx, {
      name: body.name,
      description: body.description ?? "",
      feedback: body.feedback ?? [],
      note: body.note,
    }),
  );
});
