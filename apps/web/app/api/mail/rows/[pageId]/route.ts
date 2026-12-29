import { notFound } from "@/lib/errors";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { waitUntil } from "@/server/cf";
import { first } from "@/server/db/client";
import { requireMail } from "@/server/mail/context";
import { mailDbOwner } from "@/server/mail/database";
import { mailHome } from "@/server/mail/home";
import { rowDetail } from "@/server/mail/rows";
import { patchThreads } from "@/server/mail/threads";
import { requirePermission } from "@/server/permissions";

/**
 * The email behind a page of a Mail database. The owner gets it with its whole conversation
 * (and opening it reads it). A teammate the email's page was shared with gets that one
 * message, read-only: sharing an email shares the email, not the mailbox.
 */
export const GET = route(async (request, { params }) => {
  const { pageId } = await params;
  const { user } = await requireAuthContext();
  const page = await first<{ database_id: string | null }>(
    "SELECT database_id FROM pages WHERE id = ?",
    [pageId],
  );
  const owner = page?.database_id ? await mailDbOwner(page.database_id) : null;
  if (!owner) throw notFound("That email isn’t here any more");

  if (owner !== user.id) {
    await requirePermission(user, pageId, "view");
    const home = await mailHome(owner);
    if (!home) throw notFound("That email isn’t here any more");
    const detail = await rowDetail({ workspaceId: home.workspaceId, userId: owner }, pageId);
    if (!detail || detail.kind !== "message") throw notFound("That email isn’t here any more");
    const person = await first<{ global_name: string | null; username: string }>(
      "SELECT global_name, username FROM users WHERE id = ?",
      [owner],
    );
    return json({
      kind: "message",
      message: detail.message,
      thread: { ...detail.thread, summary: null, people: [], labelIds: [], autoLabelIds: [] },
      account: null,
      chain: [],
      shared: true,
      owner: person ? { id: owner, name: person.global_name || person.username } : null,
    });
  }

  const ctx = await requireMail();
  const detail = await rowDetail(ctx, pageId);
  if (!detail) throw notFound("That email isn’t here any more");
  // Any unread email in the conversation counts: the one opened may already be read while a
  // sibling keeps the whole conversation (and Gmail's copy of it) unread.
  // `?peek=1` is a prefetch (hovering a row): it reads nothing. The marking runs after the
  // answer is on its way, so opening an email never waits on it.
  const peek = new URL(request.url).searchParams.get("peek") === "1";
  if (
    !peek &&
    detail.kind === "message" &&
    (detail.message.unread || detail.thread.unread || detail.messages?.some((m) => m.unread))
  ) {
    const threadId = detail.thread.id;
    waitUntil(
      patchThreads(ctx, [threadId], { unread: false }).catch((e) =>
        console.error("mail read mark failed", (e as Error)?.message),
      ),
    );
    detail.thread = { ...detail.thread, unread: false };
    detail.message = { ...detail.message, unread: false };
    detail.messages = detail.messages?.map((m) => ({ ...m, unread: false }));
  }
  return json(detail);
});
