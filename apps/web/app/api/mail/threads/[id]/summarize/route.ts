import { json, route } from "@/server/api/handler";
import { summarizeThread } from "@/server/mail/ai";
import { requireMail } from "@/server/mail/context";

export const POST = route(async (_request, { params }) => {
  const { id } = await params;
  const ctx = await requireMail();
  return json({ summary: await summarizeThread(ctx, id) });
});
