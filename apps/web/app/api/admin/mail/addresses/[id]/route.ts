import { json, parseBody, route } from "@/server/api/handler";
import {
  approveAddress,
  reassignAddress,
  rejectAddress,
  releaseAddress,
} from "@/server/mail/admin";
import { requirePlatformAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

/** One endpoint, one decision: approve, reject, release or reassign an address. */
export const POST = route(async (request, { params }) => {
  const admin = await requirePlatformAdmin();
  const { id } = await params;
  const body = await parseBody(
    request,
    z.discriminatedUnion("action", [
      z.object({ action: z.literal("approve") }),
      z.object({ action: z.literal("reject"), reason: z.string().max(500).nullish() }),
      z.object({ action: z.literal("release"), reason: z.string().max(500).nullish() }),
      z.object({ action: z.literal("reassign"), userId: z.string().min(1).max(40) }),
    ]),
  );
  if (body.action === "approve") await approveAddress(admin, id);
  else if (body.action === "reject") await rejectAddress(admin, id, body.reason);
  else if (body.action === "release") await releaseAddress(admin, id, body.reason);
  else await reassignAddress(admin, id, body.userId);
  return json({ ok: true });
});
