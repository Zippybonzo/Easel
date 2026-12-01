import { json, parseBody, route } from "@/server/api/handler";
import { previewAutoLabel } from "@/server/mail/ai";
import { requireMail } from "@/server/mail/context";
import { z } from "zod";

/** POST: which of the member's recent emails a draft Auto label would file, and why. */
export const POST = route(async (request) => {
  const ctx = await requireMail();
  const body = await parseBody(
    request,
    z.object({
      name: z.string().max(60).default(""),
      description: z.string().min(1).max(2000),
      offset: z.number().int().min(0).max(2000).default(0),
      scope: z.enum(["inbox", "all"]).default("inbox"),
    }),
  );
  return json(
    await previewAutoLabel(ctx, {
      name: body.name ?? "",
      description: body.description,
      offset: body.offset ?? 0,
      scope: body.scope ?? "inbox",
    }),
  );
});
