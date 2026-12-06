import { forbidden, notFound } from "@/lib/errors";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { waitUntil } from "@/server/cf";
import { db } from "@/server/db/client";
import { requireNotTrashed, requirePage } from "@/server/db/queries/pages";
import { pageDocuments } from "@/server/db/schema";
import { replaceDocument } from "@/server/durable-objects/client";
import { syncPageFileRefs } from "@/server/files";
import { atLeast, requirePermission, resolvePagePermission } from "@/server/permissions";
import { eq } from "drizzle-orm";
import { z } from "zod";

export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const auth = await getAuth();
  const level = await resolvePagePermission(auth?.user ?? null, pageId);
  if (level === "none") throw notFound();
  const locked = !!(await requirePage(pageId)).locked;
  const doc = await db().query.pageDocuments.findFirst({
    columns: { snapshotJson: true, plainText: true },
    where: eq(pageDocuments.pageId, pageId),
  });
  waitUntil(
    syncPageFileRefs(pageId, { blocks: (doc?.snapshotJson ?? []) as unknown[] }).catch(() => {}),
  );
  return json({
    blocks: doc?.snapshotJson ?? [],
    plainText: doc?.plainText ?? "",
    canEdit: atLeast(level, "edit") && !locked,
  });
});

export const PUT = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "edit");
  await requireNotTrashed(pageId);
  // The body of a locked page is as read-only over HTTP as it is over the socket.
  if ((await requirePage(pageId)).locked)
    throw forbidden("This page is locked. Unlock it to make changes");
  const { blocks } = await parseBody(request, z.object({ blocks: z.array(z.any()) }));
  await replaceDocument(pageId, blocks, user.id);
  await syncPageFileRefs(pageId, { blocks }, user);
  return json({ ok: true });
});
