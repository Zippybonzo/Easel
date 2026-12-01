import type { MailFolder, ViewFilter, ViewSort } from "@/lib/mail/types";
import { json, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { cleanFilter, getView } from "@/server/mail/labels";
import { listThreads } from "@/server/mail/store";

export const GET = route(async (request) => {
  const ctx = await requireMail();
  const p = new URL(request.url).searchParams;
  let filter: ViewFilter = { folder: "inbox" };
  let sort: ViewSort = p.get("sort") === "oldest" ? "oldest" : "newest";
  const viewId = p.get("view");
  if (viewId) {
    const view = await getView(ctx, viewId);
    if (view) {
      filter = view.filter;
      if (!p.get("sort")) sort = view.sort;
    }
  } else filter = { folder: (p.get("folder") as MailFolder) || "inbox" };
  const extra: Partial<ViewFilter> = {
    ...(p.get("account") ? { accountId: p.get("account")! } : {}),
    ...(p.get("label") ? { labelIds: [...(filter.labelIds ?? []), p.get("label")!] } : {}),
    ...(p.get("unread") === "1" ? { unread: true } : {}),
    ...(p.get("q") ? { q: p.get("q")! } : {}),
  };
  let given: Partial<ViewFilter> | null = null;
  try {
    given = p.get("filter") ? JSON.parse(p.get("filter")!) : null;
  } catch {}
  filter = cleanFilter(given ?? { ...filter, ...extra });
  const result = await listThreads(ctx, filter, {
    sort,
    cursor: p.get("cursor") ?? undefined,
    limit: Number(p.get("limit")) || undefined,
  });
  return json(result);
});
