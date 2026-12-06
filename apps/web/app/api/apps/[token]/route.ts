import { forbidden, notFound, unauthorized } from "@/lib/errors";
import { clientIp, json, route } from "@/server/api/handler";
import { getAuth } from "@/server/auth/current-user";
import { guardRead, resolvePublishedApp } from "@/server/bases/apps";

/** A published app as its visitor may know it: pages, elements and the fields they show. */
export const GET = route(async (_request, { params }) => {
  const { token } = await params;
  const found = await resolvePublishedApp(token, await getAuth());
  if (found.state === "missing") throw notFound("App not found");
  if (found.state === "signin") throw unauthorized("Sign in to use this app");
  if (found.state === "members_only")
    throw forbidden(`This app is only open to members of ${found.workspaceName}`);
  await guardRead(found.ctx, await clientIp());
  return json({ app: found.app });
});
