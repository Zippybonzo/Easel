import { json, parseBody, route } from "@/server/api/handler";
import { waitUntil } from "@/server/cf";
import { backfillAutoLabels } from "@/server/mail/ai";
import { requireMail } from "@/server/mail/context";
import { createLabel, listLabels } from "@/server/mail/labels";
import { patchThreads } from "@/server/mail/threads";
import { z } from "zod";

const labelSchema = z.object({
  name: z.string().min(1).max(60),
  color: z.string().max(20).optional(),
  description: z.string().max(2000).nullish(),
  auto: z.boolean().optional(),
  /** Threads to file under the label straight away (the ones confirmed in the preview). */
  apply: z.array(z.string().min(1).max(40)).max(200).optional(),
});

export const GET = route(async () => json({ labels: await listLabels(await requireMail()) }));

export const POST = route(async (request) => {
  const ctx = await requireMail();
  const body = await parseBody(request, labelSchema);
  const { apply, ...input } = body;
  const id = await createLabel(ctx, input);
  if (apply?.length) await patchThreads(ctx, apply, { addLabelIds: [id] });
  if (body.auto) waitUntil(backfillAutoLabels(ctx));
  return json({ id, labels: await listLabels(ctx) }, { status: 201 });
});
