import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { bool, json, timestamps } from "./_shared";

/**
 * Mail (src/lib/mail/types.ts explains the model). Everything is personal: a row belongs to
 * one member of one workspace. Worker addresses are the exception that proves the rule: an
 * address is unique across the platform, because inbound mail has to find exactly one owner.
 */

export const mailAccounts = sqliteTable(
  "mail_accounts",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    /** "gmail" | "worker" */
    kind: text("kind").notNull(),
    address: text("address").notNull(),
    name: text("name").notNull(),
    color: text("color").notNull().default("blue"),
    signatureJson: json<unknown[]>("signature_json"),
    /** Google's account id (`sub`), so reconnecting the same inbox updates it. */
    providerRef: text("provider_ref"),
    /** Both sealed with SESSION_SECRET (ai/secrets.ts). */
    refreshToken: text("refresh_token"),
    accessToken: text("access_token"),
    accessExpiresAt: text("access_expires_at"),
    /**
     * "active", or "pending" while a claimed worker address waits for a platform admin.
     * Pending addresses receive nothing and cannot send.
     */
    status: text("status").notNull().default("active"),
    requestedAt: text("requested_at"),
    decidedBy: text("decided_by"),
    decidedAt: text("decided_at"),
    /** Provider settings (IMAP host, Outlook tenant…); secrets inside are sealed. */
    configJson: json<Record<string, unknown>>("config_json"),
    /** Gmail push (users.watch): when the subscription lapses and must be renewed. */
    pushExpiresAt: text("push_expires_at"),
    syncState: text("sync_state").notNull().default("idle"),
    syncError: text("sync_error"),
    syncStartedAt: text("sync_started_at"),
    lastSyncedAt: text("last_synced_at"),
    position: integer("position").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    index("mail_accounts_user_idx").on(t.workspaceId, t.userId),
    uniqueIndex("mail_accounts_user_address_uq").on(t.workspaceId, t.userId, t.address),
    // A worker address has one owner everywhere, or inbound mail could not be routed.
    uniqueIndex("mail_accounts_worker_address_uq")
      .on(t.address)
      .where(sql`kind = 'worker'`),
  ],
);

export const mailThreads = sqliteTable(
  "mail_threads",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    accountId: text("account_id").notNull(),
    /** The provider's thread id (Gmail). Null for worker mail, which threads by headers. */
    externalId: text("external_id"),
    /** Gmail's historyId when last fetched: unchanged means nothing to refetch. */
    historyId: text("history_id"),
    subject: text("subject").notNull(),
    /** Subject without Re:/Fwd: and case, for threading worker mail. */
    subjectKey: text("subject_key").notNull().default(""),
    snippet: text("snippet").notNull().default(""),
    peopleJson: json<{ name: string; address: string; outgoing: boolean }[]>("people_json")
      .notNull()
      .$default(() => []),
    lastMessageAt: text("last_message_at").notNull(),
    messageCount: integer("message_count").notNull().default(1),
    unread: bool("unread").notNull().default(0),
    starred: bool("starred").notNull().default(0),
    inInbox: bool("in_inbox").notNull().default(1),
    trashed: bool("trashed").notNull().default(0),
    spam: bool("spam").notNull().default(0),
    /** At least one message we sent: the thread belongs in Sent. */
    hasSent: bool("has_sent").notNull().default(0),
    hasAttachment: bool("has_attachment").notNull().default(0),
    summary: text("summary"),
    /** When the AI last looked at this thread for Auto labels. */
    labelledAt: text("labelled_at"),
    ...timestamps,
  },
  (t) => [
    index("mail_threads_user_idx").on(t.workspaceId, t.userId, t.lastMessageAt),
    index("mail_threads_account_idx").on(t.accountId, t.lastMessageAt),
    uniqueIndex("mail_threads_external_uq").on(t.accountId, t.externalId),
    index("mail_threads_subject_idx").on(t.accountId, t.subjectKey),
  ],
);

export const mailMessages = sqliteTable(
  "mail_messages",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id").notNull(),
    accountId: text("account_id").notNull(),
    externalId: text("external_id"),
    /** The `Message-ID` header, without angle brackets. */
    headerId: text("header_id"),
    inReplyTo: text("in_reply_to"),
    referencesJson: json<string[]>("references_json"),
    fromAddress: text("from_address").notNull(),
    fromName: text("from_name"),
    toJson: json<{ address: string; name?: string | null }[]>("to_json").notNull(),
    ccJson: json<{ address: string; name?: string | null }[]>("cc_json").notNull(),
    bccJson: json<{ address: string; name?: string | null }[]>("bcc_json").notNull(),
    subject: text("subject").notNull(),
    snippet: text("snippet").notNull().default(""),
    textBody: text("text_body"),
    htmlBody: text("html_body"),
    sentAt: text("sent_at").notNull(),
    outgoing: bool("outgoing").notNull().default(0),
    unread: bool("unread").notNull().default(0),
    attachmentsJson:
      json<
        {
          filename: string;
          type: string;
          size: number;
          inline: boolean;
          contentId: string | null;
          /** R2 key (worker mail) or Gmail attachment id. */
          ref: string;
        }[]
      >("attachments_json").notNull(),
    /** The untouched message in R2, for mail received by the Worker. */
    rawKey: text("raw_key"),
    /** This email's page in the member's Mail database. */
    rowId: text("row_id"),
    /** Where the provider keeps it (Outlook's well-known folder name), when that matters. */
    folder: text("folder"),
    /** Flagged / starred on this message at the provider (Outlook flags messages, not threads). */
    flagged: bool("flagged").notNull().default(0),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("mail_messages_thread_idx").on(t.threadId, t.sentAt),
    uniqueIndex("mail_messages_external_uq").on(t.accountId, t.externalId),
    index("mail_messages_header_idx").on(t.accountId, t.headerId),
    index("mail_messages_row_idx").on(t.rowId),
  ],
);

export const mailLabels = sqliteTable(
  "mail_labels",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    color: text("color").notNull().default("gray"),
    description: text("description"),
    auto: bool("auto").notNull().default(0),
    position: integer("position").notNull().default(0),
    ...timestamps,
  },
  (t) => [uniqueIndex("mail_labels_name_uq").on(t.workspaceId, t.userId, t.name)],
);

export const mailThreadLabels = sqliteTable(
  "mail_thread_labels",
  {
    threadId: text("thread_id").notNull(),
    labelId: text("label_id").notNull(),
    /** The AI filed it (true) or the member did. */
    auto: bool("auto").notNull().default(0),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("mail_thread_labels_pk").on(t.threadId, t.labelId),
    index("mail_thread_labels_label_idx").on(t.labelId),
  ],
);

export const mailViews = sqliteTable(
  "mail_views",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    icon: text("icon"),
    layout: text("layout").notNull().default("list"),
    filterJson: json<Record<string, unknown>>("filter_json").notNull(),
    sort: text("sort").notNull().default("newest"),
    groupBy: text("group_by").notNull().default("none"),
    columnsJson: json<string[]>("columns_json"),
    position: integer("position").notNull().default(0),
    ...timestamps,
  },
  (t) => [index("mail_views_user_idx").on(t.workspaceId, t.userId, t.position)],
);

export const mailSnippets = sqliteTable(
  "mail_snippets",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    subject: text("subject"),
    blocksJson: json<unknown[]>("blocks_json").notNull(),
    position: integer("position").notNull().default(0),
    ...timestamps,
  },
  (t) => [index("mail_snippets_user_idx").on(t.workspaceId, t.userId, t.position)],
);

export const mailDrafts = sqliteTable(
  "mail_drafts",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    accountId: text("account_id"),
    threadId: text("thread_id"),
    replyToMessageId: text("reply_to_message_id"),
    toJson: json<unknown[]>("to_json").notNull(),
    ccJson: json<unknown[]>("cc_json").notNull(),
    bccJson: json<unknown[]>("bcc_json").notNull(),
    subject: text("subject").notNull().default(""),
    blocksJson: json<unknown[]>("blocks_json").notNull(),
    /** Easel uploads attached to the draft: `{ fileId, name, size, type }`. */
    attachmentsJson:
      json<{ fileId: string; name: string; size: number; type: string }[]>("attachments_json"),
    /** The draft's page in the Mail database (tagged Draft, or Scheduled). */
    rowId: text("row_id"),
    /** Send later: when it goes out. Null for an ordinary draft. */
    sendAt: text("send_at"),
    /** "scheduled" | "sending" | "failed" */
    sendState: text("send_state"),
    sendError: text("send_error"),
    ...timestamps,
  },
  (t) => [
    index("mail_drafts_user_idx").on(t.workspaceId, t.userId, t.updatedAt),
    index("mail_drafts_send_idx").on(t.sendState, t.sendAt),
  ],
);

export const mailContacts = sqliteTable(
  "mail_contacts",
  {
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    address: text("address").notNull(),
    name: text("name"),
    uses: integer("uses").notNull().default(1),
    /** Emails the member wrote to them: what puts a person near the top when addressing. */
    sent: integer("sent").notNull().default(0),
    lastAt: text("last_at").notNull(),
  },
  (t) => [uniqueIndex("mail_contacts_pk").on(t.workspaceId, t.userId, t.address)],
);

/**
 * A member's mail, wherever they are: the workspace their Mail database lives in (mail follows
 * the person, so every workspace's Mail opens this one) and the ids of its managed properties.
 */
export const mailUsers = sqliteTable("mail_users", {
  userId: text("user_id").primaryKey(),
  workspaceId: text("workspace_id").notNull(),
  databaseId: text("database_id"),
  /** Role → property id, e.g. { subject, from, to, date, labels, state, source, inReplyTo… }. */
  propsJson: json<Record<string, string>>("props_json"),
  /** Platform-granted: may release or rename their own claimed addresses. */
  manageAddresses: bool("manage_addresses").notNull().default(0),
  ...timestamps,
});

/** Labels mirrored to a provider (a Gmail label, an Outlook category). */
export const mailLabelRemote = sqliteTable(
  "mail_label_remote",
  {
    accountId: text("account_id").notNull(),
    labelId: text("label_id").notNull(),
    remoteId: text("remote_id").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("mail_label_remote_pk").on(t.accountId, t.labelId)],
);
