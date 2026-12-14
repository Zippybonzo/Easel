import { forbidden, rateLimited } from "@/lib/errors";
import { BIO_MAX, PRONOUNS_MAX } from "@/lib/profile";
import { json, parseBody, route } from "@/server/api/handler";
import { myProfile, updateProfile } from "@/server/profiles";
import { rateLimit } from "@/server/rate-limit";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { z } from "zod";

async function requireOwnProfile() {
  const ctx = await requireWorkspaceContext();
  if (ctx.tokenWorkspaceId || ctx.user.inspect) throw forbidden();
  return ctx;
}

/** Your profile in this workspace: the default layer, this workspace's, and what others see. */
export const GET = route(async () => {
  const ctx = await requireOwnProfile();
  return json(await myProfile(ctx.user, ctx.workspace.id));
});

const fileId = z
  .string()
  .regex(/^[0-9A-Za-z_-]{1,40}$/)
  .nullable()
  .optional();

export const PATCH = route(async (request) => {
  const ctx = await requireOwnProfile();
  const limit = await rateLimit(`profile:${ctx.user.id}`, 120, 60 * 60);
  if (!limit.ok) throw rateLimited("You’ve changed your profile a lot just now. Try again later.");
  const body = await parseBody(
    request,
    z.object({
      scope: z.enum(["base", "workspace"]),
      bio: z
        .string()
        .max(BIO_MAX * 4)
        .nullable()
        .optional(),
      pronouns: z
        .string()
        .max(PRONOUNS_MAX * 4)
        .nullable()
        .optional(),
      accent: z.string().max(12).nullable().optional(),
      accent2: z.string().max(12).nullable().optional(),
      avatarFileId: fileId,
      bannerFileId: fileId,
    }),
  );
  await updateProfile(ctx.user, ctx.workspace.id, body);
  return json(await myProfile(ctx.user, ctx.workspace.id));
});
