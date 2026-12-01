import { notFound } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { getThreadRow, threadMessages } from "@/server/mail/store";
import { patchSchema, patchThreads } from "@/server/mail/threads";

export const GET = route(async (_request, { params }) => {
  const { id } = await params;
  const ctx = await requireMail();
  let thread = await getThreadRow(ctx, id);
  if (!thread) throw notFound("That conversation isn’t here any more");
  const messages = await threadMessages(id);
  if (thread.unread) {
    // Opening a conversation reads it. The response still carries the unread flags so the
    // reader can mark what was new.
    await patchThreads(ctx, [id], { unread: false });
    thread = { ...thread, unread: false };
  }
  return json({ thread, messages });
});

export const PATCH = route(async (request, { params }) => {
  const { id } = await params;
  const ctx = await requireMail();
  const patch = await parseBody(request, patchSchema);
  if (!(await patchThreads(ctx, [id], patch)))
    throw notFound("That conversation isn’t here any more");
  return json({ thread: await getThreadRow(ctx, id) });
});
