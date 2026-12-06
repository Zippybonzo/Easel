import { AppError } from "@/lib/errors";
import { json, parseBody, route } from "@/server/api/handler";
import { toAccountDTO } from "@/server/mail/accounts";
import { requireMail } from "@/server/mail/context";
import { connectImap } from "@/server/mail/providers/imap";
import { syncAccount } from "@/server/mail/sync";
import { rateLimit } from "@/server/rate-limit";
import { z } from "zod";

const server = z.object({
  host: z.string().min(3).max(253),
  port: z.number().int().min(1).max(65535),
  secure: z.enum(["tls", "starttls"]),
});

/** Adds an IMAP + SMTP mailbox after logging in to both servers with the details given. */
export const POST = route(async (request) => {
  const ctx = await requireMail();
  // Each try logs in to two servers on the member's behalf: keep guessing slow.
  if (!(await rateLimit(`mail-imap:${ctx.userId}`, 10, 600, { durable: true })).ok)
    throw new AppError("rate_limited", "Too many tries. Wait a few minutes and try again.");
  const body = await parseBody(
    request,
    z.object({
      address: z.string().min(3).max(254),
      name: z.string().max(80).nullish(),
      username: z.string().max(254).nullish(),
      password: z.string().min(1).max(1024),
      imap: server,
      smtp: server,
    }),
  );
  const account = await connectImap(ctx, body);
  await syncAccount(account).catch(() => 0);
  return json({ account: toAccountDTO(account) }, { status: 201 });
});
