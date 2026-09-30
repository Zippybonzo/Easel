import { notFound } from "@/lib/errors";
import { endInspect } from "@/server/admin/inspect";
import { requestIpHash } from "@/server/admin/ip";
import { json, route } from "@/server/api/handler";

export const POST = route(
  async () => {
    if (!(await endInspect(await requestIpHash()))) throw notFound();
    return json({ ok: true, redirect: "/admin" });
  },
  { allowDuringInspect: true },
);
