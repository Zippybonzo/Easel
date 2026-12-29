//! Mail's own sidebar, laid out as the web app's (src/ui/mail/app/mail-sidebar.tsx): whose mail
//! shows, the views, the fixed folders and the labels.

use crate::desk::Desk;
use crate::line::Folder;
use crate::parts::{dot, ink, view_icon};
use crate::reorder::{Held, Order, ghost, row_at};
use crate::settings::Tab;
use crate::types::{Account, Boot, Label};
use crate::{labels, settings, shortcuts, views};
use gpui_kit::{
    AnyElement, App, Context, Div, DragMoveEvent, Entity, FontWeight, InteractiveElement,
    IntoElement, ParentElement, Render, Role, ScrollHandle, SharedString, Stateful,
    StatefulInteractiveElement, Styled, Window, div, prelude::FluentBuilder, px,
};
use phoenix_core::{Route, go, store};
use phoenix_model::database::{Id, View};
use phoenix_ui::{
    ActiveTheme, Avatar, Hint, IconButton, IconName, MarksSpot, Menu, Place, Spot, icon, scrollbar,
};
use serde_json::json;
use std::collections::HashMap;

const ROW: f32 = 30.;

pub struct Sidebar {
    desk: Entity<Desk>,
    who: Spot,
    /// Where each view's menu hangs, by view.
    spots: HashMap<Id, Spot>,
    labels_folded: bool,
    views: Order,
    labels: Order,
    scroll: ScrollHandle,
}

impl Sidebar {
    pub fn new(desk: Entity<Desk>, cx: &mut Context<Self>) -> Self {
        cx.observe(&desk, |_, _, cx| cx.notify()).detach();
        Self {
            desk,
            who: Spot::default(),
            spots: HashMap::new(),
            labels_folded: false,
            views: Order::default(),
            labels: Order::default(),
            scroll: ScrollHandle::new(),
        }
    }

    fn view(
        &mut self,
        view: &View,
        badge: u32,
        held: bool,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let desk = self.desk.read(cx);
        let active = desk.label.is_none() && desk.view(cx).is_some_and(|now| now.id == view.id);
        let theme = cx.theme();
        let spot = self.spots.entry(view.id.clone()).or_default().clone();
        let open = spot.is_open();
        let (faint, view) = (theme.text_tertiary, view.clone());
        let (go_to, menu) = (view.id.clone(), view.clone());
        row(SharedString::from(format!("view-{}", view.id)), view.name.to_string(), active, cx)
            .when(held, |this| this.opacity(0.85))
            .child(slot().child(view_icon(&view, 16.)))
            .child(div().flex_1().min_w_0().truncate().child(SharedString::from(&view.name)))
            .child(
                div()
                    .relative()
                    .flex_none()
                    .mr(px(-4.))
                    .min_w(px(20.))
                    .h(px(20.))
                    .when(badge > 0, |this| this.child(count(badge, open, faint)))
                    .child(
                        div()
                            .absolute()
                            .right_0()
                            .top_0()
                            .when(!open, |this| {
                                this.invisible().group_hover("row", |style| style.visible())
                            })
                            .child(
                                IconButton::new(
                                    "more",
                                    "MoreHorizontal",
                                    format!("{} options", view.name),
                                )
                                .size(px(20.), px(14.))
                                .color(faint)
                                .hover_color(theme.bg_active)
                                .spot(&spot)
                                .on_click(cx.listener(
                                    move |this, _, window, cx| {
                                        cx.stop_propagation();
                                        let (desk, view) = (this.desk.clone(), menu.clone());
                                        let place = Place::right(&spot);
                                        let build = views::menu(&desk, &view, cx);
                                        Menu::show(place, window, cx, build);
                                    },
                                )),
                            ),
                    ),
            )
            .on_click(cx.listener(move |this, _, _, cx| {
                this.desk.update(cx, |desk, cx| desk.go_to_view(&go_to, cx));
            }))
    }

    fn label(&self, label: &Label, held: bool, cx: &mut Context<Self>) -> Stateful<Div> {
        let theme = cx.theme();
        let active = self.desk.read(cx).label.as_ref() == Some(&label.id);
        let ink = ink(&label.color, cx);
        let (id, faint, edit) = (label.id.clone(), theme.text_tertiary, label.clone());
        row(SharedString::from(format!("label-{id}")), label.name.to_string(), active, cx)
            .when(held, |this| this.opacity(0.85))
            .child(
                div()
                    .h(px(20.))
                    .min_w_0()
                    .max_w(px(170.))
                    .flex()
                    .items_center()
                    .gap(px(4.))
                    .px(px(6.))
                    .rounded(px(4.))
                    .bg(theme.chip_color(&label.color))
                    .text_color(ink)
                    .text_size(px(13.))
                    .line_height(px(20.))
                    .when(label.auto, |this| {
                        this.child(icon("Sparkles").size(px(10.)).color(ink.opacity(0.75)))
                    })
                    .child(div().min_w_0().truncate().child(SharedString::from(&label.name))),
            )
            .child(div().flex_1())
            .child(
                div()
                    .relative()
                    .flex_none()
                    .mr(px(-4.))
                    .min_w(px(20.))
                    .h(px(20.))
                    .when(label.count > 0, |this| this.child(count(label.count, false, faint)))
                    .child(
                        div()
                            .absolute()
                            .right_0()
                            .top_0()
                            .invisible()
                            .group_hover("row", |style| style.visible())
                            .child(
                                IconButton::new(
                                    "edit",
                                    "MoreHorizontal",
                                    format!("Edit {}", label.name),
                                )
                                .size(px(20.), px(14.))
                                .color(faint)
                                .hover_color(theme.bg_active)
                                .on_click(cx.listener(
                                    move |this, _, window, cx| {
                                        cx.stop_propagation();
                                        labels::edit(
                                            &this.desk,
                                            Some(edit.clone()),
                                            false,
                                            window,
                                            cx,
                                        );
                                    },
                                )),
                            ),
                    ),
            )
            .on_click(cx.listener(move |this, _, _, cx| {
                this.desk.update(cx, |desk, cx| {
                    let again = desk.label.as_ref() == Some(&id);
                    desk.set_label((!again).then(|| id.clone()), cx);
                });
            }))
    }

    /// A list whose rows can be dragged into another order.
    fn sortable(
        &mut self,
        list: &'static str,
        rows: Vec<(Id, Stateful<Div>)>,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let ids: Vec<Id> = rows.iter().map(|(id, _)| id.clone()).collect();
        let rows = rows
            .into_iter()
            .map(|(id, row)| row.on_drag(Held { list, id }, |held, _, _, cx| ghost(held, cx)));
        div().id(list).flex().flex_col().children(rows).on_drag_move(cx.listener(
            move |this, event: &DragMoveEvent<Held>, _, cx| {
                let held = event.drag(cx).clone();
                if held.list != list {
                    return;
                }
                let order = if list == "views" { &mut this.views } else { &mut this.labels };
                if let Some(at) = row_at(event, px(ROW))
                    && order.drag(&held.id, ids.clone(), at)
                {
                    cx.notify();
                }
            },
        ))
    }

    fn let_go(&mut self, cx: &mut Context<Self>) {
        if let Some(ids) = self.views.drop() {
            views::reorder(&self.desk, &ids, cx);
        }
        if let Some(ids) = self.labels.drop() {
            let mailbox = self.desk.read(cx).mailbox.clone();
            mailbox.update(cx, |mailbox, cx| {
                mailbox.change_boot(
                    |boot| {
                        let place = |label: &Label| ids.iter().position(|id| *id == label.id);
                        boot.labels.sort_by_key(|label| place(label).unwrap_or(usize::MAX));
                    },
                    cx,
                );
                mailbox.save(
                    reqwest::Method::PUT,
                    "/api/mail/labels/order",
                    json!({ "ids": ids }),
                    "Couldn’t reorder the labels",
                    cx,
                );
            });
        }
        cx.notify();
    }

    fn who(&self, boot: &Boot, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let (hover, open) = (theme.sidebar_hover, self.who.is_open());
        let store = store(cx).read(cx);
        let user = &store.user;
        let picture = user.avatar_url.clone().map(SharedString::from);
        let tint = user.color.as_deref().and_then(|name| theme.text_color(name));
        let live: Vec<&Account> =
            boot.accounts.iter().filter(|account| &*account.kind != "retired").collect();
        let source = self.desk.read(cx).source.as_ref();
        let current = boot.accounts.iter().find(|account| Some(&account.id) == source);
        let under: SharedString = match (current, live.as_slice()) {
            (Some(account), _) => (&account.address).into(),
            (_, []) => "No inbox yet".into(),
            (_, [one]) => (&one.address).into(),
            (_, many) => format!("{} inboxes", many.len()).into(),
        };
        let attention = live.iter().any(|account| account.needs_help());
        div()
            .id("who")
            .role(Role::Button)
            .aria_label(SharedString::from("Inboxes"))
            .flex_none()
            .h(px(38.))
            .px(px(6.))
            .flex()
            .items_center()
            .gap(px(8.))
            .rounded(px(6.))
            .cursor_pointer()
            .hover(move |style| style.bg(hover))
            .when(open, |this| this.bg(hover))
            .child(
                Avatar::new(user.name.clone(), px(22.))
                    .picture(picture)
                    .when_some(tint, Avatar::color),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(4.))
                            .text_size(px(14.))
                            .line_height(px(20.))
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(theme.text_primary)
                            .child(div().min_w_0().truncate().child(SharedString::from(&user.name)))
                            .child(icon("ChevronDown").size(px(12.)).color(theme.text_tertiary)),
                    )
                    .child(
                        div()
                            .truncate()
                            .text_size(px(11.))
                            .line_height(px(14.))
                            .text_color(theme.text_tertiary)
                            .child(under),
                    ),
            )
            .when(attention, |this| {
                this.child(icon("AlertTriangle").size(px(13.)).color(theme.color_text_orange))
            })
            .spot(&self.who)
            .on_click(cx.listener(|this, _, window, cx| this.inboxes(window, cx)))
    }

    fn inboxes(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let desk = self.desk.clone();
        let Some(boot) = desk.read(cx).boot(cx) else {
            return;
        };
        let source = desk.read(cx).source.clone();
        let workspace = store(cx).read(cx).workspace.name.clone();
        let accounts: Vec<Account> =
            boot.accounts.iter().filter(|account| &*account.kind != "retired").cloned().collect();
        let place = Place::below(&self.who);
        Menu::show(place, window, cx, |menu| {
            let pick = |to: Option<Id>| {
                let desk = desk.clone();
                move |_: &mut Window, cx: &mut App| {
                    desk.update(cx, |desk, cx| desk.set_source(to.clone(), cx));
                }
            };
            let mut menu = menu
                .width(px(280.))
                .label("Inboxes")
                .item("Inbox", "All inboxes", pick(None))
                .checked(source.is_none());
            for account in accounts {
                let pending = &*account.status == "pending";
                let on = source.as_ref() == Some(&account.id);
                let about: SharedString = match &*account.kind {
                    _ if pending => "Waiting for approval".into(),
                    _ if account.needs_help() => match &account.sync_error {
                        Some(error) => error.into(),
                        None => "Needs attention".into(),
                    },
                    "worker" => "Easel address".into(),
                    "gmail" => "Gmail".into(),
                    "outlook" => "Outlook".into(),
                    _ => "IMAP".into(),
                };
                let color = account.color.clone();
                menu = menu
                    .item(
                        "Hourglass",
                        SharedString::from(&account.address),
                        pick(Some(account.id.clone())),
                    )
                    .description(about)
                    .disabled(pending)
                    .checked(on)
                    .when(!pending, |menu| menu.mark(move |_, cx| dot(&color, 8., cx)))
                    .when(!on && account.unread > 0, |menu| menu.hint(account.unread.to_string()));
            }
            let (add, all) = (desk.clone(), desk.clone());
            menu.rule()
                .item("Plus", "Add an inbox", move |window, cx| {
                    settings::open(&add, Tab::Accounts, window, cx);
                })
                .item("Settings", "Mail settings", move |window, cx| {
                    settings::open(&all, Tab::Accounts, window, cx);
                })
                .rule()
                .item("ArrowLeft", format!("Back to {workspace}"), |_, cx| go(Route::Home, cx))
        });
    }
}

impl Render for Sidebar {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        // Dropped outside the list, or let go with the pointer elsewhere.
        if !cx.has_active_drag() && (self.views.forget_held() || self.labels.forget_held()) {
            cx.notify();
        }
        let theme = cx.theme();
        let faint = theme.text_tertiary;
        let Some(boot) = self.desk.read(cx).boot(cx) else {
            return div().size_full().into_any_element();
        };
        let (mut own, mut folders): (Vec<View>, Vec<(Folder, View)>) = (Vec::new(), Vec::new());
        for view in self.desk.read(cx).views(cx) {
            match Folder::of(view) {
                Some(folder)
                    if folder != Folder::Inbox
                        && !folders.iter().any(|(one, _)| *one == folder) =>
                {
                    folders.push((folder, view.clone()));
                }
                _ => own.push(view.clone()),
            }
        }
        self.views.arrange(&mut own, |view| &view.id);
        let mut labels = boot.labels.clone();
        self.labels.arrange(&mut labels, |label| &label.id);
        let unread = |folder: &str| boot.folders.get(folder).map_or(0, |count| count.unread);
        let inbox = own.iter().find(|view| Folder::of(view) == Some(Folder::Inbox));
        let inbox = inbox.map(|view| view.id.clone());

        let own: Vec<(Id, Stateful<Div>)> = own
            .iter()
            .map(|view| {
                let badge = if inbox.as_ref() == Some(&view.id) { unread("inbox") } else { 0 };
                let held = self.views.is_held(&view.id);
                (view.id.clone(), self.view(view, badge, held, cx))
            })
            .collect();
        let has_views = !own.is_empty();
        let own = self.sortable("views", own, cx);
        let folders: Vec<AnyElement> = Folder::FIXED
            .iter()
            .filter_map(|folder| {
                let (_, view) = folders.iter().find(|(one, _)| one == folder)?;
                let badge = match folder {
                    Folder::Drafts => boot.draft_count,
                    Folder::Spam => unread("spam"),
                    _ => 0,
                };
                Some(self.view(view, badge, false, cx).into_any_element())
            })
            .collect();
        let (folded, none, ai) = (self.labels_folded, labels.is_empty(), boot.ai);
        let labels: Vec<(Id, Stateful<Div>)> = labels
            .iter()
            .map(|label| {
                let held = self.labels.is_held(&label.id);
                (label.id.clone(), self.label(label, held, cx))
            })
            .collect();
        let labels = self.sortable("labels", labels, cx);
        let workspace = SharedString::from(&store(cx).read(cx).workspace.name);
        let who = self.who(&boot, cx).into_any_element();
        let theme = cx.theme();
        let (hover, soft, sidebar_text) =
            (theme.bg_hover, theme.text_secondary, theme.sidebar_text);

        div()
            .size_full()
            .flex()
            .flex_col()
            .p(px(8.))
            .on_drop(cx.listener(|this, _: &Held, _, cx| this.let_go(cx)))
            .child(who)
            .child(
                div()
                    .relative()
                    .flex_1()
                    .min_h_0()
                    .mt(px(8.))
                    .mx(px(-8.))
                    .child(
                        div()
                            .id("mail-folders")
                            .size_full()
                            .overflow_y_scroll()
                            .track_scroll(&self.scroll)
                            .px(px(8.))
                            .when(has_views, |this| {
                                this.child(title("Views", cx).mt(px(4.)).child(adds(
                                    "New view",
                                    cx.listener(|this, _, window, cx| {
                                        views::add(&this.desk, window, cx);
                                    }),
                                    cx,
                                )))
                                .child(own)
                            })
                            .when(!folders.is_empty(), |this| {
                                this.child(title("Mail", cx).mt(px(16.))).children(folders)
                            })
                            .child(
                                title("Labels", cx)
                                    .mt(px(16.))
                                    .child(
                                        div()
                                            .id("fold-labels")
                                            .role(Role::Button)
                                            .aria_expanded(!folded)
                                            .aria_label(SharedString::from("Labels"))
                                            .absolute()
                                            .inset_0()
                                            .right(px(28.))
                                            .pl(px(48.))
                                            .flex()
                                            .items_center()
                                            .cursor_pointer()
                                            .child(
                                                div()
                                                    .when(!folded, |this| {
                                                        this.invisible()
                                                            .group_hover("title", |s| s.visible())
                                                    })
                                                    .child(
                                                        icon(if folded {
                                                            "ChevronRight"
                                                        } else {
                                                            "ChevronDown"
                                                        })
                                                        .size(px(11.))
                                                        .color(faint),
                                                    ),
                                            )
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                this.labels_folded = !this.labels_folded;
                                                cx.notify();
                                            })),
                                    )
                                    .child(adds(
                                        "New label",
                                        cx.listener(|this, _, window, cx| {
                                            labels::edit(&this.desk, None, false, window, cx);
                                        }),
                                        cx,
                                    )),
                            )
                            .when(!folded, |this| this.child(labels))
                            .when(!folded && none, |this| {
                                let words = if ai { "Make an Auto label" } else { "Make a label" };
                                this.child(
                                    row("make-label".into(), words.to_string(), false, cx)
                                        .text_color(faint)
                                        .child(
                                            slot().child(icon("Plus").size(px(14.)).color(faint)),
                                        )
                                        .child(words)
                                        .on_click(cx.listener(move |this, _, window, cx| {
                                            labels::edit(&this.desk, None, ai, window, cx);
                                        })),
                                )
                            }),
                    )
                    .child(scrollbar("folders-scroll", &self.scroll)),
            )
            .child(
                div()
                    .mt(px(8.))
                    .flex_none()
                    .child(
                        row("settings".into(), "Settings".to_string(), false, cx)
                            .child(slot().child(icon("Settings").size(px(16.)).color(sidebar_text)))
                            .child("Settings")
                            .on_click(cx.listener(|this, _, window, cx| {
                                settings::open(&this.desk, Tab::General, window, cx);
                            })),
                    )
                    .child(
                        div()
                            .mt(px(4.))
                            .px(px(4.))
                            .flex()
                            .items_center()
                            .gap(px(4.))
                            .child(
                                div()
                                    .id("back")
                                    .role(Role::Button)
                                    .aria_label(SharedString::from(format!("Back to {workspace}")))
                                    .h(px(28.))
                                    .px(px(6.))
                                    .flex()
                                    .min_w_0()
                                    .items_center()
                                    .gap(px(6.))
                                    .rounded(px(6.))
                                    .cursor_pointer()
                                    .text_size(px(12.))
                                    .line_height(px(18.))
                                    .text_color(faint)
                                    .hover(move |style| style.bg(hover).text_color(soft))
                                    .child(icon("ArrowLeft").size(px(13.)).color(faint))
                                    .child(
                                        div()
                                            .max_w(px(150.))
                                            .min_w_0()
                                            .truncate()
                                            .child(workspace.clone()),
                                    )
                                    .tooltip(Hint::new(format!("Back to {workspace}")).build())
                                    .on_click(|_, _, cx| go(Route::Home, cx)),
                            )
                            .child(div().flex_1())
                            .child(
                                IconButton::new("shortcuts", "CircleHelp", "Keyboard shortcuts")
                                    .size(px(28.), px(16.))
                                    .color(faint)
                                    .keys("?")
                                    .on_click(|_, window, cx| shortcuts::open(window, cx)),
                            ),
                    ),
            )
            .into_any_element()
    }
}

fn row(id: SharedString, name: String, active: bool, cx: &App) -> Stateful<Div> {
    let theme = cx.theme();
    let (hover, on) = (theme.sidebar_hover, theme.sidebar_active);
    div()
        .id(id)
        .role(Role::Button)
        .aria_label(SharedString::from(name))
        .aria_selected(active)
        .group("row")
        .h(px(ROW))
        .w_full()
        .flex_none()
        .px(px(8.))
        .flex()
        .items_center()
        .gap(px(8.))
        .rounded(px(6.))
        .cursor_pointer()
        .text_size(px(14.))
        .line_height(px(20.))
        .text_color(if active { theme.text_primary } else { theme.sidebar_text })
        .when(active, |this| this.bg(on).font_weight(FontWeight::MEDIUM))
        .when(!active, |this| this.hover(move |style| style.bg(hover)))
}

fn slot() -> Div {
    div().size(px(20.)).flex_none().flex().items_center().justify_center()
}

fn count(count: u32, hidden: bool, color: gpui_kit::Hsla) -> Div {
    div()
        .h(px(20.))
        .pr(px(4.))
        .flex()
        .items_center()
        .justify_end()
        .text_size(px(12.))
        .text_color(color)
        .font_weight(FontWeight::NORMAL)
        .when(hidden, |this| this.invisible())
        .group_hover("row", |style| style.invisible())
        .child(if count > 999 { "999+".into() } else { count.to_string() })
}

fn title(title: &'static str, cx: &App) -> Div {
    div()
        .group("title")
        .relative()
        .h(px(26.))
        .flex_none()
        .px(px(8.))
        .flex()
        .items_center()
        .text_size(px(12.))
        .line_height(px(18.))
        .font_weight(FontWeight::MEDIUM)
        .text_color(cx.theme().text_tertiary)
        .child(div().flex_1().child(title))
}

fn adds(
    label: &'static str,
    add: impl Fn(&gpui_kit::ClickEvent, &mut Window, &mut App) + 'static,
    cx: &App,
) -> Div {
    let button: IconName = "Plus";
    div().invisible().group_hover("title", |style| style.visible()).child(
        IconButton::new(label, button, label)
            .size(px(20.), px(14.))
            .color(cx.theme().text_tertiary)
            .hover_color(cx.theme().bg_active)
            .on_click(add),
    )
}
