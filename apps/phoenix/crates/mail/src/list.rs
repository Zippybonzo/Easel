//! The list: its lines under their headings. Only what's on screen is laid out.

use crate::desk::{Desk, Section};
use crate::line::{self, Line};
use crate::parts::chip_of;
use gpui_kit::{
    AnyElement, App, Context, Entity, FontWeight, InteractiveElement, IntoElement, MouseButton,
    ParentElement, Role, SharedString, Stateful, StatefulInteractiveElement, Styled, Window, div,
    prelude::FluentBuilder, px,
};
use phoenix_model::database::Id;
use phoenix_ui::{ActiveTheme, Button, ButtonKind, IconButton, Spinner, dates, icon};
use std::rc::Rc;

/// One place in the list.
#[derive(Clone)]
pub enum Item {
    Head(usize),
    Line(usize, usize),
    /// More under one heading.
    MoreIn(usize),
    /// More of the whole view: asked for as soon as it's in sight.
    More,
}

pub fn items(sections: &[Section], more: bool) -> Vec<Item> {
    let mut items = Vec::new();
    for (at, section) in sections.iter().enumerate() {
        if !section.label.is_empty() {
            items.push(Item::Head(at));
        }
        if !section.folded {
            items.extend((0..section.lines.len()).map(|line| Item::Line(at, line)));
            if section.more {
                items.push(Item::MoreIn(at));
            }
        }
    }
    if more {
        items.push(Item::More);
    }
    items
}

/// Where a line is in the list.
pub fn position(items: &[Item], sections: &[Section], id: &Id) -> Option<usize> {
    items.iter().position(|item| match item {
        Item::Line(section, line) => sections
            .get(*section)
            .and_then(|section| section.lines.get(*line))
            .is_some_and(|line| line.is_open(Some(id))),
        _ => false,
    })
}

/// `narrow` is beside an open email: two rows of words to a line.
pub fn height(narrow: bool) -> f32 {
    if narrow { 56. } else { 38. }
}

pub fn row(
    desk: &Entity<Desk>,
    sections: &Rc<Vec<Section>>,
    item: &Item,
    ix: usize,
    narrow: bool,
    cx: &App,
) -> AnyElement {
    let tall = px(height(narrow));
    match item {
        Item::Head(at) => head(desk, &sections[*at], tall, cx).into_any_element(),
        Item::Line(section, at) => {
            line_row(desk, &sections[*section].lines[*at], tall, narrow, cx).into_any_element()
        }
        Item::MoreIn(at) => {
            let (desk, key) = (desk.clone(), sections[*at].key.clone());
            div()
                .h(tall)
                .px(px(40.))
                .flex()
                .items_center()
                .child(
                    Button::new(("more-in", ix), "Load more")
                        .kind(ButtonKind::Subtle)
                        .small()
                        .on_click(move |_, _, cx| {
                            desk.update(cx, |desk, cx| desk.load_more_in(&key, cx));
                        }),
                )
                .into_any_element()
        }
        Item::More => div()
            .h(tall)
            .flex()
            .items_center()
            .justify_center()
            .child(Spinner::new(px(16.)))
            .into_any_element(),
    }
}

fn head(
    desk: &Entity<Desk>,
    section: &Section,
    tall: gpui_kit::Pixels,
    cx: &App,
) -> Stateful<gpui_kit::Div> {
    let theme = cx.theme();
    let (desk, key) = (desk.clone(), section.key.clone());
    div()
        .id(SharedString::from(format!("head-{key}")))
        .role(Role::Button)
        .aria_label(section.label.clone())
        .aria_expanded(!section.folded)
        .h(tall)
        .w_full()
        .px(px(16.))
        .pb(px(6.))
        .flex()
        .items_end()
        .gap(px(6.))
        .cursor_pointer()
        .border_b_1()
        .border_color(theme.border)
        .text_size(px(12.))
        .font_weight(FontWeight::MEDIUM)
        .text_color(theme.text_secondary)
        .child(
            icon(if section.folded { "ChevronRight" } else { "ChevronDown" })
                .size(px(12.))
                .color(theme.text_tertiary),
        )
        .child(section.label.clone())
        .on_click(move |_, _, cx| desk.update(cx, |desk, cx| desk.fold(&key, cx)))
}

fn line_row(
    desk: &Entity<Desk>,
    line: &Line,
    tall: gpui_kit::Pixels,
    narrow: bool,
    cx: &App,
) -> Stateful<gpui_kit::Div> {
    let theme = cx.theme();
    let held = desk.read(cx);
    let open = line.is_open(held.open.as_ref());
    let picked = held.selected.contains(&line.id);
    let cursor = line.is_open(held.cursor.as_ref());
    let boot = held.boot(cx);
    let labels: Vec<_> = line
        .labels
        .iter()
        .filter_map(|id| boot.as_ref()?.label(id))
        .take(if narrow { 1 } else { 3 })
        .map(|label| chip_of(label, cx))
        .collect();
    let id = line.id.clone();
    let group = SharedString::from(format!("line-{id}"));
    let when = line::when(line.at.as_ref(), dates::today());
    let mut sender = line.people.join(", ");
    if line.count <= 1 || sender.is_empty() {
        sender = line.sender.to_string();
    } else {
        sender = format!("{} {}", line.names(), line.count);
    }
    let weight = if line.unread { FontWeight::SEMIBOLD } else { FontWeight::NORMAL };

    let check = {
        let (desk, id) = (desk.clone(), id.clone());
        div()
            .id("pick")
            .role(Role::CheckBox)
            .aria_label(SharedString::from("Select"))
            .size(px(16.))
            .flex_none()
            .rounded(px(3.))
            .border_1()
            .border_color(if picked { theme.accent } else { theme.border_strong })
            .when(picked, |this| this.bg(theme.accent))
            .when(!picked, |this| {
                this.invisible().group_hover(group.clone(), |style| style.visible())
            })
            .flex()
            .items_center()
            .justify_center()
            .when(picked, |this| this.child(icon("Check").size(px(11.)).color(gpui_kit::white())))
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .on_click(move |event: &gpui_kit::ClickEvent, _, cx| {
                cx.stop_propagation();
                let range = event.modifiers().shift;
                desk.update(cx, |desk, cx| desk.pick(&id, range, cx));
            })
    };
    let dot = div()
        .size(px(7.))
        .flex_none()
        .rounded_full()
        .when(line.unread, |this| this.bg(theme.accent));

    let act = |name: &'static str, symbol: &'static str, label: &'static str| {
        let (desk, line) = (desk.clone(), line.clone());
        IconButton::new(name, symbol, label).size(px(24.), px(14.)).on_click(move |_, _, cx| {
            cx.stop_propagation();
            let lines = std::slice::from_ref(&line);
            desk.update(cx, |desk, cx| match name {
                "archive" if line.inbox => desk.archive(lines, cx),
                "archive" => desk.back_to_inbox(lines, cx),
                "trash" => desk.trash(lines, !line.trashed, cx),
                "read" => desk.mark_read(lines, line.unread, cx),
                _ => desk.star(lines, !line.starred, cx),
            });
        })
    };
    let actions = div()
        .absolute()
        .right(px(8.))
        .top(px(6.))
        .invisible()
        .group_hover(group.clone(), |style| style.visible())
        .flex()
        .gap(px(2.))
        .p(px(1.))
        .rounded(px(6.))
        .bg(theme.bg_secondary)
        .child(act("star", "Star", if line.starred { "Unstar" } else { "Star" }))
        .child(act("archive", if line.inbox { "Archive" } else { "Inbox" }, "Archive"))
        .child(act("read", "Mail", if line.unread { "Mark read" } else { "Mark unread" }))
        .child(act("trash", "Trash2", if line.trashed { "Restore" } else { "Delete" }));

    let sender = div()
        .min_w_0()
        .truncate()
        .font_weight(weight)
        .when(line.unsent, |this| this.text_color(theme.color_text_orange))
        .child(SharedString::from(sender));
    let subject = div()
        .flex_none()
        .max_w(px(if narrow { 260. } else { 360. }))
        .truncate()
        .font_weight(weight)
        .child(line.subject.clone());
    let preview = div()
        .flex_1()
        .min_w_0()
        .truncate()
        .text_color(theme.text_tertiary)
        .child(line.preview.clone());
    let marks = div()
        .flex_none()
        .flex()
        .items_center()
        .gap(px(6.))
        .when(line.starred, |this| {
            this.child(icon("Star").size(px(12.)).color(theme.color_text_yellow))
        })
        .when(line.attachments, |this| {
            this.child(icon("Paperclip").size(px(12.)).color(theme.text_tertiary))
        })
        .child(div().text_size(px(12.)).text_color(theme.text_tertiary).child(when));

    let words = if narrow {
        div()
            .flex_1()
            .min_w_0()
            .flex()
            .flex_col()
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap(px(8.))
                    .child(sender)
                    .child(marks),
            )
            .child(div().flex().gap(px(6.)).child(subject).children(labels).child(preview))
    } else {
        div()
            .flex_1()
            .min_w_0()
            .flex()
            .items_center()
            .gap(px(12.))
            .child(div().w(px(180.)).flex_none().flex().child(sender))
            .child(div().flex().gap(px(4.)).flex_none().children(labels))
            .child(subject)
            .child(preview)
            .child(marks)
    };

    let (hover_desk, open_desk, hover_id, open_id) =
        (desk.clone(), desk.clone(), id.clone(), id.clone());
    div()
        .id(group.clone())
        .role(Role::Button)
        .aria_label(line.subject.clone())
        .aria_selected(open || picked)
        .group(group)
        .relative()
        .h(tall)
        .w_full()
        .px(px(12.))
        .flex()
        .items_center()
        .gap(px(8.))
        .cursor_pointer()
        .border_b_1()
        .border_color(theme.border)
        .text_size(px(14.))
        .line_height(px(20.))
        .text_color(theme.text_primary)
        .when(open || picked, |this| this.bg(theme.bg_active))
        .when(!open && !picked, |this| {
            let hover = theme.bg_hover;
            this.when(cursor, |this| this.bg(hover)).hover(move |style| style.bg(hover))
        })
        .child(check)
        .child(dot)
        .child(words)
        .child(actions)
        .on_hover(move |over, _, cx| {
            if *over {
                let mailbox = hover_desk.read(cx).mailbox.clone();
                mailbox.update(cx, |mailbox, cx| mailbox.peek(&hover_id, cx));
            }
        })
        .on_click(move |_, _: &mut Window, cx| {
            open_desk.update(cx, |desk, cx| desk.open(&open_id, cx));
        })
}

/// Over the list while lines are picked.
pub fn selection<T>(desk: &Entity<Desk>, cx: &Context<T>) -> Option<AnyElement> {
    let picked = desk.read(cx).picked();
    if picked.is_empty() {
        return None;
    }
    let theme = cx.theme();
    let count = picked.len();
    let unread = picked.iter().any(|line| line.unread);
    let inbox = picked.iter().any(|line| line.inbox);
    let trashed = picked.iter().all(|line| line.trashed);
    let act = |name: &'static str, symbol: &'static str, label: &'static str| {
        let (desk, lines) = (desk.clone(), picked.clone());
        IconButton::new(name, symbol, label).size(px(28.), px(16.)).on_click(move |_, _, cx| {
            desk.update(cx, |desk, cx| {
                match name {
                    "archive" if inbox => desk.archive(&lines, cx),
                    "archive" => desk.back_to_inbox(&lines, cx),
                    "trash" => desk.trash(&lines, !trashed, cx),
                    "read" => desk.mark_read(&lines, unread, cx),
                    "star" => desk.star(&lines, true, cx),
                    _ => {}
                }
                desk.pick_none(cx);
            });
        })
    };
    let bar = div()
        .flex()
        .items_center()
        .gap(px(4.))
        .child(
            div()
                .mr(px(8.))
                .text_size(px(13.))
                .text_color(theme.accent)
                .child(format!("{count} selected")),
        )
        .child(act("archive", if inbox { "Archive" } else { "Inbox" }, "Archive"))
        .child(act("trash", "Trash2", if trashed { "Restore" } else { "Delete" }))
        .child(act("read", "Mail", if unread { "Mark read" } else { "Mark unread" }))
        .child(act("star", "Star", "Star"))
        .child(act("clear", "X", "Clear selection"));
    Some(bar.into_any_element())
}
