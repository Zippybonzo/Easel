import { clientIp, json, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { submitBaseForm } from "@/server/bases/forms";
import { readBody } from "@/server/bases/zod";
import { z } from "zod";

/** Public submit endpoint for base forms: rate-limited, Turnstile-checked, validated per type. */
export const POST = route(async (request, { params }) => {
  const { token } = await params;
  const auth = await getAuth();
  const body = await readBody(
    request,
    z.object({
      answers: z.record(z.string().max(40), z.any()),
      turnstileToken: z.string().max(4000).nullable().optional(),
      website: z.string().max(500).nullable().optional(),
    }),
  );
  const result = await submitBaseForm({
    token,
    answers: body.answers,
    userId: auth?.user.id ?? null,
    ip: await clientIp(),
    turnstileToken: body.turnstileToken ?? null,
    honeypot: body.website ?? null,
  });
  if (result.errors)
    return json(
      {
        error: {
          code: "bad_request",
          message: "Some answers need attention",
          details: { errors: result.errors },
        },
      },
      { status: 422 },
    );
  return json(
    { ok: true, thankYou: result.thankYou, redirectUrl: result.redirectUrl },
    { status: 201 },
  );
});
