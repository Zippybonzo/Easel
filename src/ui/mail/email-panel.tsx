"use client";

import {
  DraftCard,
  EmailActions,
  EmailConversation,
  EmailLabels,
  EmailSummary,
  type MessageDetail,
  SharedNote,
  useEmailActions,
  useEmailDetail,
  useEmailKeys,
} from "./email-view";

/**
 * An email's own page (opened full page, or from a relation, search, a link): the email and
 * its conversation in place of a page body. There is no body to write in; teammates talk about
 * an email in its comments.
 */
export function EmailPanel({ pageId }: { pageId: string }) {
  const { detail, failed, reload } = useEmailDetail(pageId);
  const message = detail?.kind === "message" ? (detail as MessageDetail) : null;
  const actions = useEmailActions(message, reload);
  useEmailKeys(!!message && !message.shared, message, actions);

  if (failed)
    return (
      <div className="mt-4 rounded-[8px] bg-[var(--bg-secondary)] px-4 py-3 text-[13px] text-[var(--text-secondary)]">
        {failed}
      </div>
    );
  if (!detail)
    return <div className="mt-4 h-[180px] animate-pulse rounded-[10px] bg-[var(--bg-secondary)]" />;
  if (detail.kind === "draft")
    return (
      <div className="mt-4">
        <DraftCard detail={detail} />
      </div>
    );
  const d = detail as MessageDetail;
  return (
    <section aria-label="Email" className="mt-4 flex flex-col gap-3">
      {d.shared ? (
        <SharedNote detail={d} />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <EmailLabels detail={d} act={actions.act} />
          <div className="ml-auto">
            <EmailActions detail={d} act={actions.act} />
          </div>
        </div>
      )}
      <EmailSummary detail={d} />
      <EmailConversation detail={d} onReply={d.shared ? undefined : actions.reply} />
    </section>
  );
}
