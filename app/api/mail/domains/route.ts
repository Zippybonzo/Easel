import { json, route } from "@/server/api/handler";
import { mailDomains } from "@/server/mail/accounts";
import { requireMail } from "@/server/mail/context";
import { domainHealth } from "@/server/mail/dns-health";

/** GET /api/mail/domains → the deployment's mail domains and whether their DNS is right. */
export const GET = route(async () => {
  await requireMail({ create: false });
  const domains = await Promise.all(mailDomains().map((d) => domainHealth(d)));
  return json({ domains });
});
