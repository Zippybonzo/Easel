import type { MailBootstrap } from "@/lib/mail/types";
import { resolveAi } from "@/server/ai/config";
import { json, route } from "@/server/api/handler";
import { env } from "@/server/cf";
import { listAccounts, mailDomains } from "@/server/mail/accounts";
import { requireMail } from "@/server/mail/context";
import {
  ensureMailDatabase,
  ensureMailFolders,
  existingMailDatabase,
  maybeRethread,
} from "@/server/mail/database";
import { googleConfigured } from "@/server/mail/google";
import { mailHome, mailPrefsOf } from "@/server/mail/home";
import { countDrafts, listLabels, listSnippets, listViews } from "@/server/mail/labels";
import { outlookConfigured } from "@/server/mail/providers/outlook";
import { folderCounts } from "@/server/mail/store";
import { getWorkspaceById } from "@/server/tenancy/workspaces";

/**
 * Everything the Mail screen starts from. `?setup=1` (the Mail screen itself) sets Mail up on
 * first use; without it (the sidebar badge, email pages) nothing is created.
 */
export const GET = route(async (request) => {
  const setup = new URL(request.url).searchParams.get("setup") === "1";
  const ctx = await requireMail({ create: setup });
  const [accounts, labels, views, snippets, folders, draftCount, ai] = await Promise.all([
    listAccounts(ctx),
    listLabels(ctx),
    listViews(ctx),
    listSnippets(ctx),
    folderCounts(ctx),
    countDrafts(ctx),
    resolveAi(ctx.workspaceId, ctx.role).then(
      (a) => ({
        on: !a.reason && !!a.features.autofill,
        model: a.models.mail ?? a.models.fast,
        admin: ctx.role === "owner" || ctx.role === "admin",
      }),
      () => ({ on: false, model: null, admin: false }),
    ),
  ]);
  folders.drafts = { count: draftCount, unread: 0 };
  const home = await mailHome(ctx.userId);
  const mailDb = home
    ? setup
      ? await ensureMailDatabase(ctx.userId)
      : await existingMailDatabase(ctx.userId)
    : null;
  if (mailDb && setup) {
    await ensureMailFolders(mailDb).catch(() => {});
    await maybeRethread(mailDb).catch(() => {});
  }
  const homeWs = mailDb ? await getWorkspaceById(mailDb.workspaceId) : null;
  const body: MailBootstrap = {
    accounts,
    labels,
    views,
    snippets,
    folders,
    draftCount,
    mailDomains: mailDomains(),
    googleConfigured: googleConfigured(),
    outlookConfigured: outlookConfigured(),
    gmailPush: !!env().GOOGLE_PUBSUB_TOPIC && !!env().GOOGLE_PUBSUB_TOKEN,
    workerSending: !!env().EMAIL,
    ai: ai.on,
    aiModel: ai.on ? ai.model : null,
    aiAdmin: ai.admin,
    database:
      mailDb && homeWs
        ? {
            id: mailDb.databaseId,
            workspaceId: mailDb.workspaceId,
            workspaceSlug: homeWs.slug,
            workspaceName: homeWs.name,
            props: mailDb.prop,
            states: mailDb.state,
            sources: mailDb.source,
          }
        : null,
    atHome: ctx.atHome,
    manageAddresses: !!home?.manageAddresses,
    prefs: mailPrefsOf(home),
  };
  return json(body);
});
