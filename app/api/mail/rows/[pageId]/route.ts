import { notFound } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { rowDetail } from "@/server/mail/rows";
import { patchThreads } from "@/server/mail/threads";

/** The email behind a page of the Mail database. Opening it reads it. */
export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const ctx = await requireMail();
  const detail = await rowDetail(ctx, pageId);
  if (!detail) throw notFound("That email isn’t here any more");
  if (detail.kind === "message" && detail.message.unread) {
    await patchThreads(ctx, [detail.thread.id], { unread: false });
    detail.thread = { ...detail.thread, unread: false };
  }
  return json(detail);
});
