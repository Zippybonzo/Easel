import { clientIp, json, parseBody, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { submitForm } from "@/server/db/queries/forms";
import { z } from "zod";

export const POST = route(async (request, { params }) => {
  const { token } = await params;
  const auth = await getAuth();
  const body = await parseBody(
    request,
    z.object({
      answers: z.record(z.any()),
      turnstileToken: z.string().nullable().optional(),
      website: z.string().max(500).nullable().optional(),
      fillToken: z.string().max(200).nullable().optional(),
    }),
  );
  const result = await submitForm({
    token,
    answers: body.answers,
    userId: auth?.user.id ?? null,
    ip: await clientIp(),
    turnstileToken: body.turnstileToken ?? null,
    honeypot: body.website ?? null,
    fillToken: body.fillToken ?? null,
  });
  return json({ ok: true, pageId: result.pageId || null }, { status: 201 });
});
