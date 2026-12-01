import { json, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { searchContacts } from "@/server/mail/labels";

export const GET = route(async (request) => {
  const ctx = await requireMail();
  const q = new URL(request.url).searchParams.get("q") ?? "";
  // Nothing typed: the people the member writes to most, to pick from straight away.
  return json({ contacts: await searchContacts(ctx, q) });
});
