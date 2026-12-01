/**
 * Mail: the shared contract between the server (src/server/mail), the API routes
 * (app/api/mail) and the UI (src/ui/mail). Nothing here touches the network or the database.
 *
 * The model, in Notion Mail's terms:
 *  - an account is somewhere mail comes in: a connected Gmail inbox, or an address on a domain
 *    Easel receives for (Cloudflare Email Routing into the Worker, e.g. thomas@zippee.me);
 *  - a thread is a row, and its properties (From, Labels, Account, Received, Status…) are what
 *    views filter, sort and group by, which is what lets Mail behave like a database;
 *  - a view is a saved filter + layout (List or Table). The built-in folders are views too;
 *  - a label is a multi-select option. An Auto label carries a description, and the AI files
 *    new mail under it without being asked.
 *
 * ── API (all under /api/mail, workspace-scoped, personal to the signed-in member) ──
 *   GET    /bootstrap                      → MailBootstrap
 *   GET    /threads?…ThreadQuery           → { threads: ThreadRow[], nextCursor: string | null }
 *   GET    /threads/:id                    → { thread: ThreadRow, messages: MessageDTO[] }   (marks read)
 *   PATCH  /threads/:id                    ← ThreadPatch                → { thread: ThreadRow }
 *   POST   /threads/bulk                   ← { ids: string[], patch: ThreadPatch }          → { updated: number }
 *   POST   /send                           ← SendInput                  → { threadId: string, messageId: string }
 *   GET    /drafts                         → { drafts: DraftDTO[] }
 *   PUT    /drafts/:id                     ← DraftInput                 → { draft: DraftDTO }
 *   DELETE /drafts/:id
 *   POST   /drafts/:id/schedule           ← ScheduleInput              → { draft: DraftDTO }
 *   DELETE /drafts/:id/schedule           (back to an ordinary draft)  → { draft: DraftDTO }
 *   GET    /messages/:id/quote            → QuoteDTO
 *   GET    /accounts                       → { accounts: AccountDTO[] }
 *   POST   /accounts                       ← { kind: "worker", localPart, domain, name? } → { account: AccountDTO }
 *   PATCH  /accounts/:id                   ← { name?, color?, signature? }
 *   DELETE /accounts/:id                   (disconnects; Gmail mail already synced is deleted)
 *   POST   /accounts/:id/sync              → { synced: number }
 *   GET    /google/connect                 → 302 to Google (then /google/callback → /w/:slug/mail)
 *   GET/POST/PATCH/DELETE /labels[/:id]    ← LabelInput
 *   GET/POST/PATCH/DELETE /views[/:id]     ← ViewInput
 *   GET/POST/PATCH/DELETE /snippets[/:id]  ← SnippetInput
 *   GET    /contacts?q=                    → { contacts: ContactDTO[] }
 *   GET    /attachments/:messageId/:index  → the file
 */

/** "retired": an address handed to someone else; its old mail stays, read-only. */
export type MailAccountKind = "gmail" | "worker" | "outlook" | "imap" | "retired";
export type MailAccountStatus = "active" | "pending";
export type MailSyncState = "idle" | "syncing" | "error" | "needs_reauth";

export type AccountDTO = {
  id: string;
  kind: MailAccountKind;
  /** "pending" while a claimed address waits for a platform admin. */
  status: MailAccountStatus;
  address: string;
  name: string;
  color: string;
  /** Appended to new mail from this address. Block JSON, like a draft body. */
  signature: unknown[] | null;
  syncState: MailSyncState;
  syncError: string | null;
  lastSyncedAt: string | null;
  unread: number;
  /**
   * Other addresses this account can send as (Gmail's "Send mail as", e.g. a custom-domain
   * address set up in Gmail settings). Verified ones only.
   */
  aliases?: { address: string; name: string | null }[];
  /** Bringing in the whole mailbox after connecting (Gmail). */
  backfill?: {
    state: "running" | "done" | "error";
    imported: number;
    error?: string | null;
  } | null;
};

export type LabelDTO = {
  id: string;
  name: string;
  color: string;
  /** Present for Auto labels: what belongs here, in the member's own words. */
  description: string | null;
  auto: boolean;
  count: number;
};

/** The folders every mailbox has. They are saved views with a fixed filter. */
export type MailFolder =
  | "inbox"
  | "starred"
  | "sent"
  | "drafts"
  | "archive"
  | "spam"
  | "trash"
  | "all";

export type ViewLayout = "list" | "table";
export type ViewSort = "newest" | "oldest";
/** What a table can be grouped by (one group per label for multi-label rows: the first). */
export type ViewGroup = "none" | "label" | "account" | "sender" | "day";
export type TableColumn = "from" | "subject" | "labels" | "account" | "received" | "status";

export type ViewFilter = {
  folder: MailFolder;
  accountId?: string;
  labelIds?: string[];
  /** Mail with none of these labels. */
  notLabelIds?: string[];
  unread?: boolean;
  starred?: boolean;
  hasAttachment?: boolean;
  /** Sender address or name contains. */
  from?: string;
  /** Free text over subject, snippet and sender. */
  q?: string;
};

export type ViewDTO = {
  id: string;
  name: string;
  icon: string | null;
  layout: ViewLayout;
  filter: ViewFilter;
  sort: ViewSort;
  group: ViewGroup;
  columns: TableColumn[];
  count: number;
  unread: number;
};

export const DEFAULT_COLUMNS: TableColumn[] = ["from", "subject", "labels", "account", "received"];

export type SnippetDTO = {
  id: string;
  name: string;
  subject: string | null;
  blocks: unknown[];
};

export type ContactDTO = {
  address: string;
  name: string | null;
  /** Emails the member has written to them. */
  sent?: number;
  /** Their profile picture, when they're someone in the member's workspace. */
  avatarUrl?: string | null;
};

export type Recipient = { address: string; name?: string | null };

export type ThreadRow = {
  id: string;
  accountId: string;
  subject: string;
  snippet: string;
  /** "Ada, me" style names for the row. Newest participant last. */
  people: { name: string; address: string; outgoing: boolean }[];
  lastMessageAt: string;
  messageCount: number;
  unread: boolean;
  starred: boolean;
  inInbox: boolean;
  trashed: boolean;
  spam: boolean;
  hasAttachment: boolean;
  /** The AI's one-line read of the thread, when it has made one. */
  summary: string | null;
  labelIds: string[];
  /** Labels the AI filed this under (as opposed to the member), so the UI can show the sparkle. */
  autoLabelIds: string[];
};

export type AttachmentDTO = {
  index: number;
  filename: string;
  type: string;
  size: number;
  inline: boolean;
  contentId: string | null;
};

export type MessageDTO = {
  id: string;
  threadId: string;
  from: Recipient;
  to: Recipient[];
  cc: Recipient[];
  bcc: Recipient[];
  subject: string;
  sentAt: string;
  outgoing: boolean;
  unread: boolean;
  /** Raw sender HTML. The reader sanitises and sandboxes it; never inject it directly. */
  html: string | null;
  text: string | null;
  snippet: string;
  attachments: AttachmentDTO[];
  /** `Message-ID` header, used when replying. */
  headerId: string | null;
};

export type ThreadPatch = {
  unread?: boolean;
  starred?: boolean;
  /** false archives (leaves the inbox), true moves it back. */
  inInbox?: boolean;
  trashed?: boolean;
  spam?: boolean;
  addLabelIds?: string[];
  removeLabelIds?: string[];
};

export type ThreadQuery = {
  view?: string;
  folder?: MailFolder;
  account?: string;
  label?: string;
  unread?: boolean;
  q?: string;
  /** The whole ViewFilter as JSON; wins over the individual fields above. */
  filter?: string;
  sort?: ViewSort;
  cursor?: string;
  limit?: number;
};

/** A file the member uploaded to Easel, attached to outgoing mail. */
export type MailAttachmentRef = { fileId: string; name: string; size: number; type: string };

export type DraftSendState = "scheduled" | "sending" | "failed";

export type DraftDTO = {
  id: string;
  accountId: string | null;
  threadId: string | null;
  replyToMessageId: string | null;
  to: Recipient[];
  cc: Recipient[];
  bcc: Recipient[];
  subject: string;
  blocks: unknown[];
  attachments: MailAttachmentRef[];
  /** Send later: when it goes out (scheduled), or when it was due (failed). */
  sendAt: string | null;
  sendState: DraftSendState | null;
  sendError: string | null;
  updatedAt: string;
};

export type DraftInput = Omit<
  DraftDTO,
  "id" | "updatedAt" | "attachments" | "sendAt" | "sendState" | "sendError"
> & { attachments?: MailAttachmentRef[] };

export type SendInput = {
  /** The draft this send finishes; it is deleted once the mail is out. */
  draftId?: string | null;
  accountId: string;
  /** Send as one of the account's aliases instead of its own address. */
  fromAddress?: string | null;
  to: Recipient[];
  cc?: Recipient[];
  bcc?: Recipient[];
  subject: string;
  blocks: unknown[];
  /** Files to attach: the member's own Easel uploads. */
  attachments?: MailAttachmentRef[];
  /** Set when replying: keeps the message in the thread and threads it for the recipient. */
  threadId?: string | null;
  replyToMessageId?: string | null;
};

/** POST /drafts/:id/schedule: the draft as it stands, and when to send it. */
export type ScheduleInput = { sendAt: string; draft: DraftInput };

/** GET /messages/:id/quote: what a reply quotes, for showing under the reply. */
export type QuoteDTO = { attribution: string; text: string };

export type LabelInput = {
  name: string;
  color?: string;
  description?: string | null;
  auto?: boolean;
};

export type ViewInput = {
  name: string;
  icon?: string | null;
  layout?: ViewLayout;
  filter: ViewFilter;
  sort?: ViewSort;
  group?: ViewGroup;
  columns?: TableColumn[];
};

export type SnippetInput = { name: string; subject?: string | null; blocks: unknown[] };

export type MailBootstrap = {
  accounts: AccountDTO[];
  labels: LabelDTO[];
  views: ViewDTO[];
  snippets: SnippetDTO[];
  /** Per built-in folder: total threads and unread ones. */
  folders: Record<MailFolder, { count: number; unread: number }>;
  draftCount: number;
  /** Domains a worker address can be claimed on, e.g. ["zippee.me"]. Empty: not set up. */
  mailDomains: string[];
  /** Whether "Connect Gmail" can work (Google OAuth credentials are configured). */
  googleConfigured: boolean;
  /** Whether "Connect Outlook" can work (a Microsoft Entra app is configured). */
  outlookConfigured: boolean;
  /** Whether Gmail accounts get push (Pub/Sub) instead of only polling. */
  gmailPush: boolean;
  /** Whether this deployment can send from worker addresses (the send_email binding exists). */
  workerSending: boolean;
  /** AI is on for this member: Auto labels and drafting suggestions are available. */
  ai: boolean;
  /** The model Auto labels run on (the workspace's Mail model), when AI is on. */
  aiModel?: string | null;
  /** The member can change that model (a workspace admin). */
  aiAdmin?: boolean;
  /**
   * The member's Mail database: every email is a page in it. Lives in their home workspace
   * (mail follows the person), which may not be the workspace they are looking from.
   */
  database: MailDatabaseInfo | null;
  /** Looking from the home workspace (the database can be shown in place). */
  atHome: boolean;
  /** A platform admin has authorised this member to release their own addresses. */
  manageAddresses: boolean;
  /** The member's own Mail preferences. */
  prefs?: { loadImages: boolean };
};

export type MailDatabaseInfo = {
  id: string;
  workspaceId: string;
  workspaceSlug: string;
  workspaceName: string;
  /** Property ids by role, for building filters and reading rows. */
  props: Record<
    | "subject"
    | "from"
    | "fromAddress"
    | "to"
    | "cc"
    | "date"
    | "labels"
    | "state"
    | "source"
    | "inReplyTo"
    | "replies"
    | "attachments"
    | "preview"
    | "summary"
    | "conversation"
    | "thread",
    string
  >;
  /** State option ids by name (Inbox, Unread, Starred, Sent, Draft, Scheduled, Archived, Spam, Deleted). */
  states: Record<string, string>;
  /** Source option id per account id. */
  sources: Record<string, string>;
};

export const LABEL_COLORS = [
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

export const FOLDER_LABELS: Record<MailFolder, string> = {
  inbox: "Inbox",
  starred: "Starred",
  sent: "Sent",
  drafts: "Drafts",
  archive: "Archive",
  spam: "Spam",
  trash: "Trash",
  all: "All mail",
};

/** One email in its reply chain, as the chain strip on an email's page lists it. */
export type ChainItem = {
  messageId: string;
  rowId: string | null;
  from: Recipient;
  sentAt: string;
  outgoing: boolean;
  snippet: string;
};

/**
 * What an email's page in the Mail database shows above its properties: the email itself, or
 * a draft to carry on with. GET /api/mail/rows/:pageId.
 */
export type MailRowDetail =
  | {
      kind: "message";
      message: MessageDTO;
      thread: ThreadRow;
      account: AccountDTO | null;
      /** The whole conversation, oldest first, with this email in it. */
      chain: ChainItem[];
      /** Every message of the conversation in full, oldest first (the owner only). */
      messages?: MessageDTO[];
      /**
       * Someone else's email, shared with the viewer: read-only, just this message (no
       * conversation, no mail actions). Teammates discuss it in the page's comments.
       */
      shared?: boolean;
      /** Who it was shared by (the mailbox's owner), for a shared email. */
      owner?: { id: string; name: string } | null;
    }
  | { kind: "draft"; draft: DraftDTO };

/** One DNS check on a mail domain (GET /api/mail/domains). */
export type DomainCheck = {
  id: string;
  area: "receive" | "send" | "both";
  label: string;
  /** "unknown": the lookup itself failed. */
  status: "ok" | "warn" | "missing" | "unknown";
  found: string[];
  expected: string[];
  fix: string;
};

export type DomainHealth = {
  domain: string;
  /** Mail to the domain reaches Easel (MX, SPF, DKIM for routing). */
  receive: boolean;
  /** Mail from the domain is signed and authorised (Email Sending's SPF and DKIM). */
  send: boolean;
  checks: DomainCheck[];
  checkedAt: string;
};
