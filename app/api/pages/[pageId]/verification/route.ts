import { verificationExpiryOptions } from "@/database/properties/verification";
import { json, parseBody, route } from "@/server/api/handler";
import { requirePageContext } from "@/server/wiki/context";
import {
  assertCanVerify,
  canVerify,
  clearVerification,
  readPageWikiState,
  readVerification,
  setVerification,
} from "@/server/wiki/verification";
import { z } from "zod";

const body = z.object({
  expiry: z.enum(verificationExpiryOptions.map((o) => o.id) as [string, ...string[]]),
  customDate: z.string().max(40).nullish(),
});

export const GET = route(async (_request, { params }) => {
  const { pageId } = await params;
  const { level, role, workspaceId } = await requirePageContext(pageId, "view");
  const state = await readPageWikiState(pageId, workspaceId);
  return json({ ...state, canVerify: canVerify(level, role) });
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
