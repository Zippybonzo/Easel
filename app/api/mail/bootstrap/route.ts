import type { MailBootstrap } from "@/lib/mail/types";
import { resolveAi } from "@/server/ai/config";
import { json, route } from "@/server/api/handler";
import { env } from "@/server/cf";
import { listAccounts, mailDomains } from "@/server/mail/accounts";
import { requireMail } from "@/server/mail/context";
import { googleConfigured } from "@/server/mail/google";
import { countDrafts, listLabels, listSnippets, listViews } from "@/server/mail/labels";
import { folderCounts } from "@/server/mail/store";

export const GET = route(async () => {
  const ctx = await requireMail();
  const [accounts, labels, views, snippets, folders, draftCount, ai] = await Promise.all([
    listAccounts(ctx),
    listLabels(ctx),
    listViews(ctx),
    listSnippets(ctx),
    folderCounts(ctx),
    countDrafts(ctx),
    resolveAi(ctx.workspaceId, ctx.role).then(
      (a) => !a.reason && !!a.features.autofill,
      () => false,
    ),
  ]);
  folders.drafts = { count: draftCount, unread: 0 };
  const body: MailBootstrap = {
    accounts,
    labels,
    views,
    snippets,
    folders,
    draftCount,
    mailDomains: mailDomains(),
    googleConfigured: googleConfigured(),
    workerSending: !!env().EMAIL,
    ai,
  };
  return json(body);
});
