import { json, parseBody, route } from "@/server/api/handler";
import { claimWorkerAddress, listAccounts, toAccountDTO } from "@/server/mail/accounts";
import { requireMail } from "@/server/mail/context";
import { z } from "zod";

export const GET = route(async () => json({ accounts: await listAccounts(await requireMail()) }));

export const POST = route(async (request) => {
  const ctx = await requireMail();
  const body = await parseBody(
    request,
    z.object({
      kind: z.literal("worker"),
      localPart: z.string().min(1).max(64),
      domain: z.string().min(3).max(100),
      name: z.string().max(80).nullish(),
    }),
  );
  return json({ account: toAccountDTO(await claimWorkerAddress(ctx, body)) }, { status: 201 });
});
