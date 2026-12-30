//! The list of Mail's keys.

use gpui_kit::{
    App, AppContext, Context, DismissEvent, EventEmitter, FocusHandle, Focusable, IntoElement,
    ParentElement, Render, Styled, Window, div, px,
};
use phoenix_ui::{ActiveTheme, DialogFrame, open_dialog};

const KEYS: [(&str, &str); 14] = [
    ("J / K", "Next and previous"),
    ("Enter", "Open"),
    ("Esc", "Close, or clear the selection"),
    ("X", "Select"),
    ("E", "Archive, or move to Inbox"),
    ("#", "Move to Trash"),
    ("S", "Star"),
    ("Shift+I / Shift+U", "Mark read or unread"),
    ("R", "Reply"),
    ("C", "Write a new email"),
    ("/", "Search"),
    ("G then I", "Inbox"),
    ("G then S, D, A, T", "Sent, Drafts, All mail, Trash"),
    ("?", "These shortcuts"),
];

struct Shortcuts {
    focus: FocusHandle,
}

impl EventEmitter<DismissEvent> for Shortcuts {}

impl Focusable for Shortcuts {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl Render for Shortcuts {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let (soft, faint) = (theme.text_secondary, theme.text_tertiary);
        let rows = KEYS.iter().map(|(key, does)| {
            div()
                .h(px(26.))
                .flex()
                .items_center()
                .justify_between()
                .text_size(px(13.))
                .child(div().text_color(soft).child(*does))
                .child(div().text_color(faint).child(*key))
        });
        DialogFrame::new("Keyboard shortcuts").child(div().flex().flex_col().children(rows))
    }
}

pub fn open(window: &mut Window, cx: &mut App) {
    let dialog = cx.new(|cx| Shortcuts { focus: cx.focus_handle() });
    open_dialog(dialog, px(380.), window, cx);
}
