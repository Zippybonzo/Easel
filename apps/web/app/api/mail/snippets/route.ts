import { json, parseBody, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { listSnippets, saveSnippet } from "@/server/mail/labels";
import { z } from "zod";

const snippetSchema = z.object({
  name: z.string().min(1).max(80),
  subject: z.string().max(200).nullish(),
  blocks: z.array(z.any()).max(500),
});

export const GET = route(async () => json({ snippets: await listSnippets(await requireMail()) }));

export const POST = route(async (request) => {
  const ctx = await requireMail();
  return json(
    { snippet: await saveSnippet(ctx, await parseBody(request, snippetSchema)) },
    { status: 201 },
  );
});
