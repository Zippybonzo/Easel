//! Mail's settings: what it does, the inboxes and ways to add one, and the labels. Signing in to
//! Google or Microsoft happens in the browser, and so does setting up a domain.

use crate::desk::Desk;
use crate::labels;
use crate::mailbox::why;
use crate::parts::{dot, label_chip};
use crate::types::{Account, Boot};
use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    AnyElement, App, AppContext, AsyncApp, Context, DismissEvent, Entity, EventEmitter,
    FocusHandle, Focusable, FontWeight, InteractiveElement, IntoElement, ParentElement, Render,
    SharedString, StatefulInteractiveElement, Styled, Subscription, Task, Window, div,
    prelude::FluentBuilder, px,
};
use phoenix_core::{Config, Route, open_in_browser};
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, Choice, Confirm, DialogFrame, Select, Switch, TextInput,
    Toast, open_dialog, setting,
};
use reqwest::Method;
use serde_json::{Value, json};
use std::time::Duration;

/// Which part is open.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Tab {
    General,
    Accounts,
    Labels,
}

/// A provider's servers: name, IMAP host and port, SMTP host, port and whether it's STARTTLS,
/// and the addresses that mean it's them.
struct Preset {
    name: &'static str,
    imap: (&'static str, u16),
    smtp: (&'static str, u16, bool),
    domains: &'static [&'static str],
    hint: &'static str,
}

const PRESETS: [Preset; 6] = [
    Preset {
        name: "Another provider",
        imap: ("", 993),
        smtp: ("", 465, false),
        domains: &[],
        hint: "",
    },
    Preset {
        name: "Fastmail",
        imap: ("imap.fastmail.com", 993),
        smtp: ("smtp.fastmail.com", 465, false),
        domains: &["fastmail.com", "fastmail.fm", "messagingengine.com"],
        hint: "Use an app password from Fastmail’s Privacy & Security settings.",
    },
    Preset {
        name: "iCloud Mail",
        imap: ("imap.mail.me.com", 993),
        smtp: ("smtp.mail.me.com", 587, true),
        domains: &["icloud.com", "me.com", "mac.com"],
        hint: "Use an app-specific password from your Apple Account settings.",
    },
    Preset {
        name: "Gmail (app password)",
        imap: ("imap.gmail.com", 993),
        smtp: ("smtp.gmail.com", 465, false),
        domains: &["gmail.com", "googlemail.com"],
        hint: "Needs 2-Step Verification and an app password from your Google Account.",
    },
    Preset {
        name: "Outlook.com (IMAP)",
        imap: ("outlook.office365.com", 993),
        smtp: ("smtp.office365.com", 587, true),
        domains: &["outlook.com", "hotmail.com", "live.com", "msn.com"],
        hint: "Connect Outlook is easier; use this only if your organisation allows IMAP.",
    },
    Preset {
        name: "Yahoo Mail",
        imap: ("imap.mail.yahoo.com", 993),
        smtp: ("smtp.mail.yahoo.com", 465, false),
        domains: &["yahoo.com", "ymail.com"],
        hint: "Use an app password from Yahoo’s account security page.",
    },
];

/// The IMAP form.
struct Other {
    preset: usize,
    /// Picked by hand, so the address no longer chooses.
    picked: bool,
    address: Entity<InputState>,
    password: Entity<InputState>,
    name: Entity<InputState>,
    username: Entity<InputState>,
    imap: (Entity<InputState>, Entity<InputState>, bool),
    smtp: (Entity<InputState>, Entity<InputState>, bool),
    busy: bool,
    wrong: Option<SharedString>,
    _typed: Subscription,
}

struct Settings {
    desk: Entity<Desk>,
    tab: Tab,
    focus: FocusHandle,
    /// The address being asked for.
    local: Entity<InputState>,
    domain: Option<SharedString>,
    claiming: bool,
    other: Option<Other>,
    /// Looking for the inbox being connected in the browser.
    watching: Task<()>,
    _watch: Vec<Subscription>,
}

impl EventEmitter<DismissEvent> for Settings {}

impl Focusable for Settings {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

/// What the server will take as the part before the @.
fn clean_local(text: &str) -> String {
    let text = text.to_lowercase();
    let text = text.split('@').next().unwrap_or_default();
    text.chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "._+-".contains(*c))
        .take(40)
        .collect()
}

fn preset_for(address: &str) -> Option<usize> {
    let domain = address.split_once('@')?.1.to_lowercase();
    PRESETS.iter().position(|preset| preset.domains.iter().any(|one| *one == domain))
}

fn kind_label(kind: &str) -> &'static str {
    match kind {
        "gmail" => "Gmail",
        "outlook" => "Outlook",
        "worker" => "Easel address",
        "retired" => "Handed over",
        _ => "IMAP",
    }
}

fn status(account: &Account) -> String {
    if !account.is_active() {
        return "Waiting for a platform admin to approve it".into();
    }
    if &*account.kind == "retired" {
        return "Now someone else’s. Old mail stays here, read-only.".into();
    }
    match &*account.sync_state {
        "syncing" => return "Syncing…".into(),
        "needs_reauth" => return "Needs to be reconnected".into(),
        "error" => {
            return account.sync_error.as_deref().unwrap_or("Couldn’t sync").to_string();
        }
        _ => {}
    }
    if &*account.kind == "worker" {
        return "Receiving mail as it arrives".into();
    }
    if let Some(backfill) = &account.backfill {
        match &*backfill.state {
            "running" => {
                return format!(
                    "Importing your whole mailbox… {} conversations so far",
                    backfill.imported
                );
            }
            "error" => {
                let why = backfill.error.as_deref().unwrap_or("something went wrong");
                return format!("Import paused: {why}");
            }
            _ => {}
        }
    }
    match account.last_synced_at.as_deref().and_then(crate::line::time) {
        Some(at) => format!("Synced {}", crate::line::long_when(&at)),
        None => "Not synced yet".into(),
    }
}

impl Settings {
    fn request(
        &mut self,
        method: Method,
        path: String,
        body: Value,
        trouble: &'static str,
        cx: &mut Context<Self>,
    ) {
        let mailbox = self.desk.read(cx).mailbox.clone();
        mailbox.update(cx, |mailbox, cx| mailbox.save(method, &path, body, trouble, cx));
    }

    /// Asks now and then, while something is happening somewhere else.
    fn watch_for_it(&mut self, cx: &mut Context<Self>) {
        let mailbox = self.desk.read(cx).mailbox.clone();
        self.watching = cx.spawn(async move |_, cx: &mut AsyncApp| {
            // Ten minutes is plenty for a sign-in.
            for _ in 0..150 {
                cx.background_executor().timer(Duration::from_secs(4)).await;
                mailbox.update(cx, |mailbox, cx| mailbox.refresh_boot(cx));
            }
        });
    }

    fn browse(&self, path: &str, cx: &mut Context<Self>) {
        match cx.global::<Config>().server.join(path) {
            Ok(url) => cx.open_url(url.as_str()),
            Err(_) => Toast::new("Couldn’t open your browser").error().show(cx),
        }
    }

    fn connect_google(&mut self, cx: &mut Context<Self>) {
        #[derive(serde::Deserialize)]
        struct Link {
            url: String,
        }
        let client = self.desk.read(cx).mailbox.read(cx).client.clone();
        if client.session().is_none() {
            return;
        }
        // Google's sign-in comes back without the app's session, so the server is told who it's
        // for up front.
        let reply = client.get::<Link>("/api/mail/google/connect?desktop=1");
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let link = reply.await;
            let _ = this.update(cx, |this, cx| match link {
                Ok(link) => {
                    cx.open_url(&link.url);
                    Toast::new("Finish signing in in your browser.").show(cx);
                    this.watch_for_it(cx);
                }
                Err(error) => {
                    Toast::new(why(&error, "Couldn’t start connecting Google.")).error().show(cx);
                }
            });
        })
        .detach();
    }

    fn connect_outlook(&mut self, cx: &mut Context<Self>) {
        self.browse("/api/mail/outlook/connect", cx);
        Toast::new("Sign in to Easel in your browser first if it asks.").show(cx);
        self.watch_for_it(cx);
    }

    fn disconnect(&mut self, account: Account, window: &mut Window, cx: &mut Context<Self>) {
        let address = &account.address;
        let (title, detail, action) = if !account.is_active() {
            (
                format!("Withdraw {address}?"),
                "The request is cancelled. You can ask again later, if nobody else has."
                    .to_string(),
                "Withdraw",
            )
        } else if &*account.kind == "worker" {
            (
                format!("Disconnect {address}?"),
                "The address is released for good: mail sent to it stops arriving, what’s here \
                 is deleted, and someone else can claim it."
                    .to_string(),
                "Release address",
            )
        } else {
            (
                format!("Disconnect {address}?"),
                format!(
                    "Its mail is removed from Easel. Nothing changes in {} itself.",
                    kind_label(&account.kind)
                ),
                "Disconnect",
            )
        };
        let this = cx.entity();
        Confirm::new(title).detail(detail).action(action).ask(window, cx, move |_, cx| {
            let path = format!("/api/mail/accounts/{}", account.id);
            this.update(cx, |this, cx| {
                let trouble = "Couldn’t disconnect that account";
                this.request(Method::DELETE, path, json!({}), trouble, cx);
            });
        });
    }

    fn claim(&mut self, cx: &mut Context<Self>) {
        let local = clean_local(&self.local.read(cx).value());
        let boot = self.desk.read(cx).boot(cx);
        let domain = self.domain.clone().or_else(|| {
            boot.as_ref()?.mail_domains.first().map(|domain| domain.to_string().into())
        });
        let (Some(domain), false, false) = (domain, local.is_empty(), self.claiming) else {
            return;
        };
        let mailbox = self.desk.read(cx).mailbox.clone();
        let client = mailbox.read(cx).client.clone();
        if client.session().is_none() {
            return;
        }
        self.claiming = true;
        cx.notify();
        let body = json!({ "kind": "worker", "localPart": local, "domain": domain.as_ref() });
        let reply = client.send::<Value>(Method::POST, "/api/mail/accounts", &body);
        let address = format!("{local}@{domain}");
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let done = reply.await;
            let _ = this.update(cx, |this, cx| {
                this.claiming = false;
                match done {
                    Ok(_) => {
                        let words = format!(
                            "Requested {address}. It’s yours once a platform admin approves it."
                        );
                        Toast::new(words).success().show(cx);
                        mailbox.update(cx, |mailbox, cx| mailbox.refresh_boot(cx));
                    }
                    Err(error) => {
                        Toast::new(why(&error, "Couldn’t request that address")).error().show(cx);
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn open_other(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.other.take().is_some() {
            return cx.notify();
        }
        let mut field = |value: &str, hint: &str, cx: &mut Context<Self>| {
            let (value, hint) = (value.to_string(), hint.to_string());
            cx.new(|cx| InputState::new(window, cx).placeholder(hint).default_value(value))
        };
        let address = field("", "you@example.com", cx);
        let name = field("", "Name people see (optional)", cx);
        let username = field("", "Username, if it isn’t your address", cx);
        let imap = (field("", "IMAP server", cx), field("993", "Port", cx), false);
        let smtp = (field("", "SMTP server", cx), field("465", "Port", cx), false);
        let password =
            cx.new(|cx| InputState::new(window, cx).placeholder("Password").masked(true));
        address.update(cx, |input, cx| input.focus(window, cx));
        let typed = cx.subscribe_in(&address, window, |this, address, event, window, cx| {
            if let InputEvent::Change = event {
                let guess = preset_for(&address.read(cx).value());
                if let (Some(guess), Some(other)) = (guess, &this.other)
                    && !other.picked
                    && other.preset != guess
                {
                    this.choose(guess, window, cx);
                }
                cx.notify();
            }
        });
        self.other = Some(Other {
            preset: 0,
            picked: false,
            address,
            password,
            name,
            username,
            imap,
            smtp,
            busy: false,
            wrong: None,
            _typed: typed,
        });
        cx.notify();
    }

    fn choose(&mut self, preset: usize, window: &mut Window, cx: &mut Context<Self>) {
        let Some(other) = &mut self.other else {
            return;
        };
        other.preset = preset;
        let it = &PRESETS[preset];
        (other.imap.2, other.smtp.2) = (false, it.smtp.2);
        let fields = [
            (&other.imap.0, it.imap.0.to_string()),
            (&other.imap.1, it.imap.1.to_string()),
            (&other.smtp.0, it.smtp.0.to_string()),
            (&other.smtp.1, it.smtp.1.to_string()),
        ];
        for (input, value) in fields {
            input.update(cx, |input, cx| input.set_value(value, window, cx));
        }
        cx.notify();
    }

    fn connect_other(&mut self, cx: &mut Context<Self>) {
        let mailbox = self.desk.read(cx).mailbox.clone();
        let client = mailbox.read(cx).client.clone();
        let Some(other) = &mut self.other else {
            return;
        };
        if other.busy || client.session().is_none() {
            return;
        }
        let read = |input: &Entity<InputState>| input.read(cx).value().trim().to_string();
        let server = |(host, port, starttls): &(Entity<InputState>, Entity<InputState>, bool)| {
            let (host, port) = (read(host), read(port).parse::<u16>().ok()?);
            let secure = if *starttls { "starttls" } else { "tls" };
            (host.len() >= 3 && port > 0)
                .then(|| json!({ "host": host, "port": port, "secure": secure }))
        };
        let address = read(&other.address);
        let password = other.password.read(cx).value().to_string();
        let (Some(imap), Some(smtp)) = (server(&other.imap), server(&other.smtp)) else {
            other.wrong = Some("Fill in both servers and their ports.".into());
            return cx.notify();
        };
        if !address.contains('@') || password.is_empty() {
            other.wrong = Some("Fill in your address and password.".into());
            return cx.notify();
        }
        let optional = |text: String| Some(text).filter(|text| !text.is_empty());
        let body = json!({
            "address": address,
            "name": optional(read(&other.name)),
            "username": optional(read(&other.username)),
            "password": password,
            "imap": imap,
            "smtp": smtp,
        });
        (other.busy, other.wrong) = (true, None);
        cx.notify();
        let reply = client.send::<Value>(Method::POST, "/api/mail/imap", &body);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let done = reply.await;
            let _ = this.update(cx, |this, cx| {
                match done {
                    Ok(_) => {
                        this.other = None;
                        let words = format!("{address} is connected. Pulling in your mail…");
                        Toast::new(words).success().show(cx);
                        mailbox.update(cx, |mailbox, cx| mailbox.refresh_boot(cx));
                    }
                    Err(error) => {
                        if let Some(other) = &mut this.other {
                            other.busy = false;
                            other.wrong = Some(why(
                                &error,
                                "Couldn’t connect. Check the details and try again.",
                            ));
                        }
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn general(&self, boot: &Boot, cx: &mut Context<Self>) -> AnyElement {
        let on = boot.prefs.is_some_and(|prefs| prefs.load_images);
        let this = cx.entity();
        let switch = Switch::new("load-images", "Load images automatically", on).on_change(
            move |on, _, cx| {
                this.update(cx, |this, cx| {
                    let mailbox = this.desk.read(cx).mailbox.clone();
                    mailbox.update(cx, |mailbox, cx| {
                        mailbox.change_boot(
                            |boot| boot.prefs.get_or_insert_default().load_images = on,
                            cx,
                        );
                    });
                    let body = json!({ "loadImages": on });
                    let path = "/api/mail/prefs".to_string();
                    this.request(Method::PATCH, path, body, "Couldn’t save that", cx);
                });
            },
        );
        let about = "Show pictures in every email straight away. Off, they wait for “Load \
                     images”: many senders use them to see when you open a message.";
        div()
            .child(setting("Load images automatically", Some(about.into()), switch, cx))
            .child(setting(
                "Domains and Google sign-in",
                Some("Checking a domain’s records and setting up Google are in the web app.".into()),
                Button::new("web-settings", "Open in browser")
                    .small()
                    .on_click(|_, _, cx| open_in_browser(&Route::Mail, cx)),
                cx,
            ))
            .into_any_element()
    }

    fn accounts(&self, boot: &Boot, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let (faint, hover) = (theme.text_tertiary, theme.bg_hover);
        let mut list = div().flex().flex_col();
        for (ix, account) in boot.accounts.iter().enumerate() {
            let kind = &*account.kind;
            let active = account.is_active();
            let broken = &*account.sync_state == "needs_reauth";
            let id = account.id.clone();
            let mut row = div()
                .id(("account", ix))
                .px(px(8.))
                .py(px(8.))
                .flex()
                .items_center()
                .gap(px(10.))
                .rounded(px(8.))
                .hover(move |style| style.bg(hover))
                .child(dot(&account.color, 10., cx))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .child(
                            div()
                                .truncate()
                                .font_weight(FontWeight::MEDIUM)
                                .child(SharedString::from(&account.address)),
                        )
                        .child(div().truncate().text_size(px(12.)).text_color(faint).child(
                            format!("{} · {}", kind_label(kind), status(account)),
                        )),
                );
            let running = account.backfill.as_ref().is_some_and(|b| &*b.state == "running");
            if kind == "gmail" && active && !broken && !running {
                let done = account.backfill.as_ref().is_some_and(|b| &*b.state == "done");
                let path = format!("/api/mail/accounts/{id}/backfill");
                let words = if done { "Import again" } else { "Import everything" };
                row = row.child(
                    Button::new(("backfill", ix), words)
                        .kind(ButtonKind::Subtle)
                        .small()
                        .on_click(cx.listener(move |this, _, _, cx| {
                            let trouble = "Couldn’t start the import";
                            this.request(Method::POST, path.clone(), json!({}), trouble, cx);
                            Toast::new("Importing in the background. Older mail fills in.").show(cx);
                        })),
                );
            }
            if broken {
                let outlook = kind == "outlook";
                row = row.child(Button::new(("reconnect", ix), "Reconnect").small().on_click(
                    cx.listener(move |this, _, _, cx| {
                        if outlook {
                            this.connect_outlook(cx);
                        } else {
                            this.connect_google(cx);
                        }
                    }),
                ));
            } else if active && !matches!(kind, "worker" | "retired") {
                let path = format!("/api/mail/accounts/{id}/sync");
                row = row.child(
                    Button::new(("sync-account", ix), "Sync now")
                        .kind(ButtonKind::Subtle)
                        .small()
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.request(Method::POST, path.clone(), json!({}), "Couldn’t sync", cx);
                        })),
                );
            }
            // Addresses are for good unless an admin is the one asking.
            if kind == "worker" && active && !boot.manage_addresses {
                row = row.child(div().text_size(px(12.)).text_color(faint).child("Permanent"));
            } else if kind != "retired" {
                let words = if !active {
                    "Withdraw"
                } else if kind == "worker" {
                    "Release"
                } else {
                    "Disconnect"
                };
                let account = account.clone();
                row = row.child(
                    Button::new(("disconnect", ix), words)
                        .kind(ButtonKind::Danger)
                        .small()
                        .on_click(cx.listener(move |this, _, window, cx| {
                            this.disconnect(account.clone(), window, cx);
                        })),
                );
            }
            list = list.child(row);
        }

        let adding = div()
            .flex()
            .flex_wrap()
            .gap(px(8.))
            .child(
                Button::new("google", "Connect Gmail")
                    .kind(ButtonKind::Primary)
                    .disabled(!boot.google_configured)
                    .on_click(cx.listener(|this, _, _, cx| this.connect_google(cx))),
            )
            .child(
                Button::new("outlook", "Connect Outlook")
                    .disabled(!boot.outlook_configured)
                    .on_click(cx.listener(|this, _, _, cx| this.connect_outlook(cx))),
            )
            .child(
                Button::new("imap", "Other mailbox (IMAP)")
                    .on_click(cx.listener(|this, _, window, cx| this.open_other(window, cx))),
            );
        let note = |words: &'static str| div().text_size(px(12.)).text_color(faint).child(words);
        div()
            .flex()
            .flex_col()
            .gap(px(12.))
            .child(list)
            .child(adding)
            .when(!boot.google_configured, |this| {
                this.child(note("Google sign-in isn’t set up for this deployment yet."))
            })
            .when(!boot.outlook_configured, |this| {
                this.child(note("Outlook isn’t set up for this deployment yet."))
            })
            .children(self.other.as_ref().map(|other| self.other_form(other, cx)))
            .children(self.address(boot, cx))
            .into_any_element()
    }

    fn address(&self, boot: &Boot, cx: &mut Context<Self>) -> Option<gpui_kit::Div> {
        let first = boot.mail_domains.first()?;
        let domain: SharedString =
            self.domain.clone().unwrap_or_else(|| first.to_string().into());
        let choices: Vec<Choice> = boot
            .mail_domains
            .iter()
            .map(|one| Choice::new(one.to_string(), format!("@{one}")))
            .collect();
        let this = cx.entity();
        let select = Select::new("domain", "Domain", domain, choices).on_change(move |value, _, cx| {
            this.update(cx, |this, cx| {
                this.domain = Some(value);
                cx.notify();
            });
        });
        let theme = cx.theme();
        Some(
            div()
                .pt(px(12.))
                .flex()
                .flex_col()
                .gap(px(6.))
                .border_t_1()
                .border_color(theme.border)
                .child(div().font_weight(FontWeight::MEDIUM).child("Get your own address"))
                .child(div().text_size(px(12.)).text_color(theme.text_secondary).child(
                    "Mail sent to it arrives here, and you can write from it. A platform admin \
                     approves addresses, and they stay yours for good.",
                ))
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(8.))
                        .child(div().flex_1().min_w_0().child(TextInput::new(&self.local)))
                        .child(select)
                        .child(
                            Button::new("claim", "Request")
                                .busy(self.claiming)
                                .on_click(cx.listener(|this, _, _, cx| this.claim(cx))),
                        ),
                ),
        )
    }

    fn other_form(&self, other: &Other, cx: &mut Context<Self>) -> gpui_kit::Div {
        let choices: Vec<Choice> = PRESETS
            .iter()
            .enumerate()
            .map(|(ix, preset)| Choice::new(ix.to_string(), preset.name))
            .collect();
        let this = cx.entity();
        let provider = Select::new("provider", "Provider", other.preset.to_string(), choices)
            .boxed()
            .on_change(move |value, window, cx| {
                this.update(cx, |this, cx| {
                    let picked = value.parse().unwrap_or(0);
                    if let Some(other) = &mut this.other {
                        other.picked = true;
                    }
                    this.choose(picked, window, cx);
                });
            });
        let server = |which: &'static str,
                      host: &Entity<InputState>,
                      port: &Entity<InputState>,
                      starttls: bool,
                      cx: &mut Context<Self>| {
            div()
                .flex()
                .items_center()
                .gap(px(8.))
                .child(div().flex_1().min_w_0().child(TextInput::new(host)))
                .child(div().w(px(72.)).child(TextInput::new(port)))
                .child(
                    Button::new(which, if starttls { "STARTTLS" } else { "SSL/TLS" }).on_click(
                        cx.listener(move |this, _, _, cx| {
                            if let Some(other) = &mut this.other {
                                let it = if which == "imap" {
                                    &mut other.imap.2
                                } else {
                                    &mut other.smtp.2
                                };
                                *it = !*it;
                                cx.notify();
                            }
                        }),
                    ),
                )
        };
        let imap = server("imap", &other.imap.0, &other.imap.1, other.imap.2, cx);
        let smtp = server("smtp", &other.smtp.0, &other.smtp.1, other.smtp.2, cx);
        let theme = cx.theme();
        let hint = PRESETS[other.preset].hint;
        div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .p(px(12.))
            .rounded(px(8.))
            .border_1()
            .border_color(theme.border)
            .child(TextInput::new(&other.address))
            .child(TextInput::new(&other.name))
            .child(provider)
            .when(!hint.is_empty(), |this| {
                this.child(div().text_size(px(12.)).text_color(theme.text_secondary).child(hint))
            })
            .child(TextInput::new(&other.password))
            .child(div().text_size(px(12.)).text_color(theme.text_tertiary).child(
                "Stored encrypted, and only used to fetch and send your mail.",
            ))
            .child(TextInput::new(&other.username))
            .child(imap)
            .child(smtp)
            .children(other.wrong.clone().map(|wrong| {
                div().text_size(px(13.)).text_color(theme.danger_text).child(wrong)
            }))
            .child(
                div().flex().justify_end().child(
                    Button::new("connect-imap", "Connect")
                        .kind(ButtonKind::Primary)
                        .busy(other.busy)
                        .on_click(cx.listener(|this, _, _, cx| this.connect_other(cx))),
                ),
            )
    }

    fn labels(&self, boot: &Boot, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let (faint, soft, hover) = (theme.text_tertiary, theme.text_secondary, theme.bg_hover);
        let mut list = div().flex().flex_col();
        for (ix, label) in boot.labels.iter().enumerate() {
            let about = label.description.as_deref().unwrap_or(if label.auto {
                "Auto label"
            } else {
                ""
            });
            let edit = label.clone();
            list = list.child(
                div()
                    .id(("label", ix))
                    .px(px(8.))
                    .py(px(6.))
                    .flex()
                    .items_center()
                    .gap(px(10.))
                    .rounded(px(6.))
                    .cursor_pointer()
                    .hover(move |style| style.bg(hover))
                    .child(label_chip(
                        SharedString::from(&label.name),
                        &label.color,
                        label.auto,
                        22.,
                        13.,
                        cx,
                    ))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .truncate()
                            .text_size(px(13.))
                            .text_color(faint)
                            .child(about.to_string()),
                    )
                    .child(div().text_size(px(12.)).text_color(faint).child(label.count.to_string()))
                    .on_click(cx.listener(move |this, _, window, cx| {
                        labels::edit(&this.desk, Some(edit.clone()), false, window, cx);
                    })),
            );
        }
        div()
            .flex()
            .flex_col()
            .gap(px(12.))
            .child(div().text_color(soft).child(
                "Labels are options of the Mail database’s Labels property. An Auto label has a \
                 description, and AI files new mail under it as it arrives.",
            ))
            .child(list)
            .child(
                div()
                    .flex()
                    .gap(px(8.))
                    .child(Button::new("new-label", "New label").small().on_click(cx.listener(
                        |this, _, window, cx| labels::edit(&this.desk, None, false, window, cx),
                    )))
                    .when(boot.ai, |row| {
                        row.child(Button::new("new-auto", "New Auto label").small().on_click(
                            cx.listener(|this, _, window, cx| {
                                labels::edit(&this.desk, None, true, window, cx);
                            }),
                        ))
                    }),
            )
            .into_any_element()
    }
}

impl Render for Settings {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let tabs = [(Tab::General, "General"), (Tab::Accounts, "Inboxes"), (Tab::Labels, "Labels")];
        let tabs = tabs.map(|(tab, name)| {
            let kind = if tab == self.tab { ButtonKind::SoftPrimary } else { ButtonKind::Subtle };
            Button::new(name, name).kind(kind).small().on_click(cx.listener(move |this, _, _, cx| {
                this.tab = tab;
                cx.notify();
            }))
        });
        let body = match self.desk.read(cx).boot(cx) {
            Some(boot) => match self.tab {
                Tab::General => self.general(&boot, cx),
                Tab::Accounts => self.accounts(&boot, cx),
                Tab::Labels => self.labels(&boot, cx),
            },
            None => div().child("Mail hasn’t loaded yet.").into_any_element(),
        };
        div().track_focus(&self.focus).flex().flex_col().min_h_0().max_h_full().child(
            DialogFrame::new("Mail settings")
                .child(div().pb(px(12.)).flex().gap(px(4.)).children(tabs))
                .child(body),
        )
    }
}

pub fn open(desk: &Entity<Desk>, tab: Tab, window: &mut Window, cx: &mut App) {
    let desk = desk.clone();
    let dialog = cx.new(|cx| {
        let local = cx.new(|cx| InputState::new(window, cx).placeholder("name"));
        let mailbox = desk.read(cx).mailbox.clone();
        let watch = vec![
            cx.observe(&mailbox, |_, _, cx| cx.notify()),
            cx.subscribe(&local, |this: &mut Settings, _, event, cx| {
                if let InputEvent::PressEnter { .. } = event {
                    this.claim(cx);
                }
            }),
        ];
        mailbox.update(cx, |mailbox, cx| mailbox.refresh_boot(cx));
        Settings {
            desk,
            tab,
            focus: cx.focus_handle(),
            local,
            domain: None,
            claiming: false,
            other: None,
            watching: Task::ready(()),
            _watch: watch,
        }
    });
    open_dialog(dialog, px(620.), window, cx);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_picks_its_provider() {
        assert_eq!(preset_for("a@icloud.com").map(|ix| PRESETS[ix].name), Some("iCloud Mail"));
        assert_eq!(preset_for("a@example.com"), None);
        assert_eq!(clean_local("Ada Lovelace@zippee.me"), "adalovelace");
    }
}
