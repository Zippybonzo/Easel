import { json, route } from "@/server/api/handler";
import { requireMail } from "@/server/mail/context";
import { listDrafts } from "@/server/mail/labels";

export const GET = route(async () => json({ drafts: await listDrafts(await requireMail()) }));
