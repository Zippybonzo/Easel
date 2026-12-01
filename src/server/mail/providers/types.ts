import type { MailAccountKind, Recipient, ThreadPatch } from "@/lib/mail/types";
import type { mailAccounts, mailMessages } from "../../db/schema";

/**
 * Where mail comes from and goes to. Each kind of account (Gmail, a worker address, Outlook,
 * IMAP) implements this; everything above it (threads, rows, views, compose) is shared.
 * Providers file what they fetch through `store.ts` (`recordMessage` or their own upsert +
 * `refreshThread`), which keeps the Mail database's rows in step.
 */

export type AccountRecord = typeof mailAccounts.$inferSelect;
export type MessageRecord = typeof mailMessages.$inferSelect;

export type OutgoingAttachment = {
  filename: string;
  type: string;
  bytes: Uint8Array;
  /** An image the HTML shows via `cid:<contentId>`. */
  inline: boolean;
  contentId?: string | null;
};

export type OutgoingMail = {
  from: Recipient;
  to: Recipient[];
  cc: Recipient[];
  bcc: Recipient[];
  subject: string;
  html: string;
  text: string;
  attachments: OutgoingAttachment[];
  inReplyTo: string | null;
  references: string[];
  /** Our thread this belongs to (a reply), if any. */
  threadId: string | null;
};

export type SyncResult = {
  /** Threads fetched or refreshed this pass. */
  fetched: number;
  /** Our ids of threads that did not exist before: announced and sent to Auto labels. */
  created: string[];
};

/** A label as a provider sees it, for mirroring (Gmail labels, Outlook categories…). */
export type LabelRef = { id: string; name: string; color: string };

export interface MailProvider {
  kind: MailAccountKind;
  /** One pass of pulling new mail. Throw `ProviderAuthError` when the member must reconnect. */
  sync(account: AccountRecord): Promise<SyncResult>;
  send(
    account: AccountRecord,
    mail: OutgoingMail,
  ): Promise<{ threadId: string; messageId: string }>;
  /** Mirrors a change made in Easel onto the provider. Best effort. */
  pushPatch(account: AccountRecord, externalThreadId: string, patch: ThreadPatch): Promise<void>;
  /** Mirrors label changes, where the provider has labels. */
  pushLabels?(
    account: AccountRecord,
    externalThreadId: string,
    add: LabelRef[],
    remove: LabelRef[],
  ): Promise<void>;
  attachment(account: AccountRecord, message: MessageRecord, ref: string): Promise<BodyInit>;
  /** Revoke grants, stop push subscriptions… before the account's rows are deleted. */
  disconnect?(account: AccountRecord): Promise<void>;
  /** Called by the cron: renew push subscriptions and the like. */
  maintain?(account: AccountRecord): Promise<void>;
}

/** The member has to reconnect: the account goes to `needs_reauth`. */
export class ProviderAuthError extends Error {}
