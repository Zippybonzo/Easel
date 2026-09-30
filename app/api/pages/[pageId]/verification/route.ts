import { verificationExpiryOptions } from "@/database/properties/verification";
import { json, parseBody, route } from "@/server/api/handler";
import { backlinksMode } from "@/server/wiki/backlinks";
import { requirePageContext } from "@/server/wiki/context";
import {
  assertCanVerify,
  canVerify,
  clearVerification,
  readVerification,
  setVerification,
} from "@/server/wiki/verification";
import { isWiki } from "@/server/wiki/wiki";
import { z } from "zod";

const body = z.object({
  expiry: z.enum(verificationExpiryOptions.map((o) => o.id) as [string, ...string[]]),
  customDate: z.string().max(40).nullish(),
});

export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { level, role, workspaceId } = await requirePageContext(pageId, "view");
  const [verification, wiki, mode] = await Promise.all([
    readVerification(pageId, workspaceId),
    isWiki(pageId, workspaceId),
    backlinksMode(pageId, workspaceId),
  ]);
  return json({ verification, wiki, backlinksMode: mode, canVerify: canVerify(level, role) });
});

export const POST = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user, level, role, workspaceId } = await requirePageContext(pageId, "full");
  assertCanVerify(level, role);
  const input = await parseBody(request, body);
  await setVerification({
    pageId,
    workspaceId,
    userId: user.id,
    expiry: input.expiry as never,
    customDate: input.customDate,
  });
  return json({ verification: await readVerification(pageId, workspaceId) });
});

export const DELETE = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { level, role, workspaceId } = await requirePageContext(pageId, "full");
  assertCanVerify(level, role);
  await clearVerification(pageId, workspaceId);
  return json({ verification: null });
});
