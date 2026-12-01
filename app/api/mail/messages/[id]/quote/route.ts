import { notFound } from "@/lib/errors";
import type { QuoteDTO } from "@/lib/mail/types";
import { json, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { ownedMessage, quotedFrom } from "@/server/mail/send";

/** What a reply to this message quotes, for the compose window's "•••" preview. */
export const GET = route(async (_request, { params }) => {
  const { id } = await params;
  const message = await ownedMessage(await requireMail(), id);
  if (!message) throw notFound("That message isn’t here any more");
  const { attribution, text } = quotedFrom(message);
  return json({ attribution, text } satisfies QuoteDTO);
});
