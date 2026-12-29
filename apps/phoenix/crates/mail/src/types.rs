//! What the server says about someone's mail (src/lib/mail/types.ts in the web app).

// Some of this is for what Mail doesn't draw yet: filter chips, moving a whole conversation.
#![allow(dead_code)]

use phoenix_model::database::Id;
use phoenix_model::{lenient, readable};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::Arc;

type Text = Arc<str>;

/// Somewhere mail comes in: a connected inbox, or an address on a domain Easel receives for.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Account {
    pub id: Id,
    /// `gmail`, `outlook`, `worker`, `imap`, or `retired`: handed to someone else, read-only.
    pub kind: Text,
    /// `pending` while a claimed address waits for an admin.
    pub status: Text,
    pub address: Text,
    pub name: Text,
    pub color: Text,
    pub signature: Option<Vec<Value>>,
    /// `idle`, `syncing`, `error` or `needs_reauth`.
    pub sync_state: Text,
    pub sync_error: Option<Text>,
    pub last_synced_at: Option<Text>,
    pub unread: u32,
    /// Other addresses it can send as.
    #[serde(deserialize_with = "readable")]
    pub aliases: Vec<Person>,
    #[serde(deserialize_with = "lenient")]
    pub backfill: Option<Backfill>,
}

/// Bringing in the whole mailbox after connecting.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Backfill {
    /// `running`, `done` or `error`.
    pub state: Text,
    pub imported: u32,
    pub error: Option<Text>,
}

impl Account {
    pub fn is_active(&self) -> bool {
        &*self.status == "active"
    }

    /// Can be written from.
    pub fn can_send(&self) -> bool {
        self.is_active() && &*self.kind != "retired"
    }

    pub fn needs_help(&self) -> bool {
        self.is_active() && matches!(&*self.sync_state, "needs_reauth" | "error")
    }

    pub fn reconnect_path(&self) -> &'static str {
        if &*self.kind == "outlook" {
            "/api/mail/outlook/connect"
        } else {
            "/api/mail/google/connect"
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Label {
    pub id: Id,
    pub name: Text,
    pub color: Text,
    /// What belongs under it, for a label the AI files mail by.
    pub description: Option<Text>,
    pub auto: bool,
    pub count: u32,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Snippet {
    pub id: Id,
    pub name: Text,
    pub subject: Option<Text>,
    pub blocks: Vec<Value>,
}

/// Someone mail is from or to.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Person {
    pub address: Text,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<Text>,
}

impl Person {
    pub fn known_as(&self) -> &Text {
        self.name.as_ref().filter(|name| !name.trim().is_empty()).unwrap_or(&self.address)
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Contact {
    pub address: Text,
    pub name: Option<Text>,
    pub sent: Option<u32>,
    pub avatar_url: Option<Text>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Thread {
    pub id: Id,
    pub account_id: Id,
    pub subject: Text,
    pub snippet: Text,
    pub last_message_at: Text,
    pub message_count: u32,
    pub unread: bool,
    pub starred: bool,
    pub in_inbox: bool,
    pub trashed: bool,
    pub spam: bool,
    pub has_attachment: bool,
    /// The AI's short read of the conversation, once it has made one.
    pub summary: Option<Text>,
    pub label_ids: Vec<Id>,
    pub auto_label_ids: Vec<Id>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Attachment {
    pub index: u32,
    pub filename: Text,
    #[serde(rename = "type")]
    pub kind: Text,
    pub size: u64,
    pub inline: bool,
    pub content_id: Option<Text>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Message {
    pub id: Id,
    pub thread_id: Id,
    pub from: Person,
    pub to: Vec<Person>,
    pub cc: Vec<Person>,
    pub bcc: Vec<Person>,
    pub subject: Text,
    pub sent_at: Text,
    pub outgoing: bool,
    pub unread: bool,
    /// As the sender wrote it. Only ever shown cleaned, and inside a contained web view.
    pub html: Option<Text>,
    pub text: Option<Text>,
    pub snippet: Text,
    #[serde(deserialize_with = "readable")]
    pub attachments: Vec<Attachment>,
    pub header_id: Option<Text>,
}

/// What changes about a conversation.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Patch {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unread: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub starred: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub in_inbox: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trashed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spam: Option<bool>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub add_label_ids: Vec<Id>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub remove_label_ids: Vec<Id>,
}

/// A file someone uploaded to Easel, going out with a mail.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SentFile {
    pub file_id: Id,
    pub name: Text,
    pub size: u64,
    #[serde(rename = "type")]
    pub kind: Text,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Draft {
    pub id: Id,
    pub account_id: Option<Id>,
    pub thread_id: Option<Id>,
    pub reply_to_message_id: Option<Id>,
    pub to: Vec<Person>,
    pub cc: Vec<Person>,
    pub bcc: Vec<Person>,
    pub subject: Text,
    pub blocks: Vec<Value>,
    #[serde(deserialize_with = "readable")]
    pub attachments: Vec<SentFile>,
    pub send_at: Option<Text>,
    /// `scheduled`, `sending` or `failed`.
    pub send_state: Option<Text>,
    pub send_error: Option<Text>,
    pub updated_at: Text,
}

/// A draft as it's saved.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftInput {
    pub account_id: Option<Id>,
    pub thread_id: Option<Id>,
    pub reply_to_message_id: Option<Id>,
    pub to: Vec<Person>,
    pub cc: Vec<Person>,
    pub bcc: Vec<Person>,
    pub subject: String,
    pub blocks: Vec<Value>,
    pub attachments: Vec<SentFile>,
}

/// What a reply quotes underneath it.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Quote {
    pub attribution: Text,
    pub text: Text,
}

/// `GET /api/mail/bootstrap`
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Boot {
    #[serde(deserialize_with = "readable")]
    pub accounts: Vec<Account>,
    #[serde(deserialize_with = "readable")]
    pub labels: Vec<Label>,
    #[serde(deserialize_with = "readable")]
    pub snippets: Vec<Snippet>,
    pub folders: BTreeMap<Text, FolderCount>,
    pub draft_count: u32,
    /// Domains an address can be claimed on. None: not set up.
    pub mail_domains: Vec<Text>,
    pub google_configured: bool,
    pub outlook_configured: bool,
    /// Google tells the server about new mail, so it needn't be asked every minute.
    pub gmail_push: bool,
    pub worker_sending: bool,
    pub ai: bool,
    pub ai_model: Option<Text>,
    pub ai_admin: bool,
    pub database: Option<Info>,
    pub at_home: bool,
    pub manage_addresses: bool,
    #[serde(deserialize_with = "lenient")]
    pub prefs: Option<Prefs>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct FolderCount {
    pub count: u32,
    pub unread: u32,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Prefs {
    pub load_images: bool,
}

/// The database every email is a page in.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Info {
    pub id: Id,
    pub workspace_id: Id,
    pub workspace_slug: Text,
    pub workspace_name: Text,
    pub props: Props,
    /// The State property's options by name: Inbox, Unread, Starred, Sent, Draft, Scheduled,
    /// Archived, Spam, Deleted.
    pub states: BTreeMap<Text, Id>,
    /// The Source property's option for each account.
    pub sources: BTreeMap<Id, Id>,
}

/// Which property holds what.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Props {
    pub subject: Id,
    pub from: Id,
    pub from_address: Id,
    pub to: Id,
    pub cc: Id,
    pub date: Id,
    pub labels: Id,
    pub state: Id,
    pub source: Id,
    pub in_reply_to: Id,
    pub replies: Id,
    pub attachments: Id,
    pub preview: Id,
    pub summary: Id,
    pub conversation: Id,
    pub thread: Id,
}

impl Props {
    /// Whether it's part of the mailbox itself. A view's other properties show as extras.
    pub fn has(&self, id: &str) -> bool {
        [
            &self.subject,
            &self.from,
            &self.from_address,
            &self.to,
            &self.cc,
            &self.date,
            &self.labels,
            &self.state,
            &self.source,
            &self.in_reply_to,
            &self.replies,
            &self.attachments,
            &self.preview,
            &self.summary,
            &self.conversation,
            &self.thread,
        ]
        .iter()
        .any(|one| &***one == id)
    }
}

impl Info {
    pub fn state(&self, name: &str) -> Option<&Id> {
        self.states.get(name)
    }
}

impl Boot {
    pub fn account(&self, id: &str) -> Option<&Account> {
        self.accounts.iter().find(|account| &*account.id == id)
    }

    /// The account a row's Source stands for.
    pub fn account_of(&self, source: Option<&str>) -> Option<&Account> {
        let source = source?;
        let sources = &self.database.as_ref()?.sources;
        let (id, _) = sources.iter().find(|(_, option)| &***option == source)?;
        self.account(id)
    }

    pub fn label(&self, id: &str) -> Option<&Label> {
        self.labels.iter().find(|label| &*label.id == id)
    }

    pub fn senders(&self) -> impl Iterator<Item = &Account> {
        self.accounts.iter().filter(|account| account.can_send())
    }

    /// Whether `address` is one of theirs.
    pub fn is_mine(&self, address: &str) -> bool {
        self.accounts.iter().any(|account| {
            account.address.eq_ignore_ascii_case(address)
                || account.aliases.iter().any(|a| a.address.eq_ignore_ascii_case(address))
        })
    }

    pub fn inbox_unread(&self) -> u32 {
        self.folders.get("inbox").map_or(0, |folder| folder.unread)
    }
}

/// `GET /api/mail/rows/:pageId`: an email as its page shows it, or a draft to carry on with.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Detail {
    Message(Box<Conversation>),
    Draft { draft: Box<Draft> },
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Conversation {
    pub message: Message,
    pub thread: Thread,
    #[serde(deserialize_with = "lenient")]
    pub account: Option<Account>,
    /// All of it, oldest first. Only its owner is sent this.
    #[serde(deserialize_with = "lenient")]
    pub messages: Option<Vec<Message>>,
    /// Someone else's, shared with whoever is reading: this one message, and nothing to do to it.
    pub shared: bool,
    #[serde(deserialize_with = "lenient")]
    pub owner: Option<Owner>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Owner {
    pub id: Id,
    pub name: Text,
}

impl Conversation {
    pub fn messages(&self) -> &[Message] {
        match &self.messages {
            Some(messages) if !messages.is_empty() => messages,
            _ => std::slice::from_ref(&self.message),
        }
    }
}

/// A label as it's saved.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct LabelInput {
    pub name: String,
    pub color: Text,
    pub description: Option<String>,
    pub auto: bool,
}
