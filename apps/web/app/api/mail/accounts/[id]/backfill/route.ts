import { badRequest } from "@/lib/errors";
import { json, route } from "@/server/api/handler";
import { getAccount } from "@/server/mail/accounts";
import { requireMail } from "@/server/mail/context";
import { startBackfill } from "@/server/mail/sync";

/** POST: bring in the account's whole mailbox (again), in the background. Gmail only. */
export const POST = route(async (_request, { params }) => {
  const { id } = await params;
  const account = await getAccount(await requireMail(), id);
  if (account.kind !== "gmail")
    throw badRequest("Only Gmail inboxes can import everything for now");
  return json({ started: await startBackfill(account, { force: true }) });
});
