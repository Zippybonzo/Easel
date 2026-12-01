import { json, parseBody, route } from "@/server/api/handler";
import { waitUntil } from "@/server/cf";
import { backfillAutoLabels } from "@/server/mail/ai";
import { requireMail } from "@/server/mail/context";
import { deleteLabel, listLabels, updateLabel } from "@/server/mail/labels";
import { patchThreads } from "@/server/mail/threads";
import { z } from "zod";

const schema = z.object({
  name: z.string().min(1).max(60).optional(),
  color: z.string().max(20).optional(),
  description: z.string().max(2000).nullish(),
  auto: z.boolean().optional(),
  /** Threads to file under the label straight away (the ones confirmed in the preview). */
  apply: z.array(z.string().min(1).max(40)).max(200).optional(),
});

export const PATCH = route(async (request, { params }) => {
  const { id } = await params;
  const ctx = await requireMail();
  const body = await parseBody(request, schema);
  const { apply, ...patch } = body;
  await updateLabel(ctx, id, patch);
  if (apply?.length) await patchThreads(ctx, apply, { addLabelIds: [id] });
  if (body.auto || body.description) waitUntil(backfillAutoLabels(ctx));
  return json({ labels: await listLabels(ctx) });
});

export const DELETE = route(async (_request, { params }) => {
  const { id } = await params;
  const ctx = await requireMail();
  await deleteLabel(ctx, id);
  return json({ labels: await listLabels(ctx) });
});
