import { notFound } from "@/lib/errors";
import { requestIpHash } from "@/server/admin/ip";
import { listAdminFailures } from "@/server/admin/jobs";
import { json, parseBody, route } from "@/server/api/handler";
import { db } from "@/server/db/client";
import { retryFailure } from "@/server/queue/failures";
import { auditEntry, requirePlatformAdmin } from "@/server/tenancy/platform";
import { z } from "zod";

export const GET = route(async () => {
  await requirePlatformAdmin();
  return json({ failures: await listAdminFailures() });
});

export const POST = route(async (request) => {
  const admin = await requirePlatformAdmin();
  const { id } = await parseBody(request, z.object({ id: z.string() }));
  if (!(await retryFailure(id, null))) throw notFound();
  await db().batch([
    auditEntry(admin, {
      action: "job.retry",
      targetType: "job_failure",
      targetId: id,
      ipHash: await requestIpHash(),
    }),
  ] as [any, ...any[]]);
  return json({ ok: true });
});
