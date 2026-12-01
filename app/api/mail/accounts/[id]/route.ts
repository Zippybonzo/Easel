import { json, parseBody, route } from "@/server/api/handler";
import { disconnectAccount, toAccountDTO, updateAccount } from "@/server/mail/accounts";
import { requireMail } from "@/server/mail/context";
import { z } from "zod";

export const PATCH = route(async (request, { params }) => {
  const { id } = await params;
  const ctx = await requireMail();
  const body = await parseBody(
    request,
    z.object({
      name: z.string().max(80).optional(),
      color: z.string().max(20).optional(),
      signature: z.array(z.any()).max(200).nullable().optional(),
    }),
  );
  return json({ account: toAccountDTO(await updateAccount(ctx, id, body)) });
});

export const DELETE = route(async (_request, { params }) => {
  const { id } = await params;
  await disconnectAccount(await requireMail(), id);
  return json({ ok: true });
});
