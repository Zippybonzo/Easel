import { json, route } from "@/server/api/handler";
import { getAccount } from "@/server/mail/accounts";
import { requireMail } from "@/server/mail/context";
import { syncAccount } from "@/server/mail/sync";

export const POST = route(async (_request, { params }) => {
  const { id } = await params;
  const account = await getAccount(await requireMail(), id);
  return json({ synced: await syncAccount(account) });
});
