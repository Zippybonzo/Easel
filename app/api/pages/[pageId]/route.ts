import { forbidden, notFound } from "@/lib/errors";
import { patchBlockedByLock } from "@/lib/page-lock";
import { compactPageStyle, resolvePageStyle, zPageStyle } from "@/lib/page-style";
import { zPageCover, zPageIcon } from "@/lib/zod";
import { json, parseBody, requireAuthContext, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { carriesContent, isDiscardedPage, reviveDiscarded } from "@/server/db/queries/discard";
import {
  archivePage,
  getPage,
  requireNotTrashed,
  requirePage,
  updatePage,
} from "@/server/db/queries/pages";
import { invalidateSidebar } from "@/server/db/queries/sidebar";
import { setPageLock } from "@/server/durable-objects/client";
import { syncPageFileRefs } from "@/server/files";
import { requirePermission, resolvePagePermission } from "@/server/permissions/resolve";
import { z } from "zod";

const patchBody = z.object({
  title: z.string().max(2000).optional(),
  description: z.string().max(2000).optional(),
  icon: zPageIcon.nullable().optional(),
  cover: zPageCover.nullable().optional(),
  fullWidth: z.boolean().optional(),
  smallText: z.boolean().optional(),
  font: z.enum(["default", "serif", "mono"]).optional(),
  style: zPageStyle.nullable().optional(),
  locked: z.boolean().optional(),
});

export const GET = route(async (request, { params }) => {
  const { pageId } = await params;
  const auth = await getAuth();
  const level = await resolvePagePermission(auth?.user ?? null, pageId);
  if (level === "none") throw notFound();
  const page = await requirePage(pageId);
  const url = new URL(request.url);
  if (url.searchParams.get("summary") === "1")
    return json({
      id: page.id,
      title: page.title,
      ...(page.title.trim() ? {} : { firstLine: page.firstLine }),
      icon: page.iconJson,
      kind: page.kind,
      archived: !!page.archived,
    });
  return json({ page, permission: level });
});

export const PATCH = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  const level = await requirePermission(user, pageId, "edit");
  const patch = await parseBody(request, patchBody);
  // A title (or icon, cover, description) that lands just after the page was discarded as
  // unused, say typed in another tab in the same instant, wins: the page comes back with it.
  // (Read straight from D1, before anything caches the page row for this request.)
  if (carriesContent(patch) && (await isDiscardedPage(pageId))) await reviveDiscarded(pageId);
  await requireNotTrashed(pageId);
  if (patch.locked !== undefined && level !== "full")
    throw forbidden("Only people with full access can lock a page");
  // A locked page keeps its title, icon, cover, description and look as well as its content.
  // Unlocking (alone or with other changes) is the way back in.
  if (patchBlockedByLock((await requirePage(pageId)).locked, patch))
    throw forbidden("This page is locked. Unlock it to make changes");
  const page = await updatePage(
    pageId,
    {
      ...patch,
      ...(patch.style !== undefined
        ? { style: patch.style ? compactPageStyle(resolvePageStyle(patch.style)) : null }
        : {}),
    },
    user.id,
  );
  if (patch.icon !== undefined || patch.cover !== undefined)
    await syncPageFileRefs(pageId, { icon: patch.icon, cover: patch.cover }, user);
  if (patch.locked !== undefined) await setPageLock(pageId, patch.locked);
  if (patch.title !== undefined || patch.icon !== undefined) await invalidateSidebar();
  return json({ page });
});

export const DELETE = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  await requirePermission(user, pageId, "full");
  await archivePage(pageId, user.id, true);
  await invalidateSidebar();
  return json({ ok: true });
});
