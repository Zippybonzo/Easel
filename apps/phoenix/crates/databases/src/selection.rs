//! The strip that stands where the view tabs are while rows are ticked (ui/bulk-actions.tsx).

use crate::kind::property_icon;
use crate::parts::quiet_button;
use crate::pickers;
use crate::surface::Surface;
use gpui_kit::{
    AnyElement, ClickEvent, Context, FontWeight, InteractiveElement, IntoElement, ParentElement,
    SharedString, StatefulInteractiveElement, Styled, div, prelude::FluentBuilder, px,
};
use phoenix_model::database::{Id, Property};
use phoenix_ui::{ActiveTheme, Place};

/// How many properties get a button of their own.
const QUICK: usize = 5;

impl Surface {
    pub fn selection_bar(&mut self, cx: &mut Context<Self>) -> Option<AnyElement> {
        if self.grid.ticked.is_empty() {
            return None;
        }
        let data = self.data.read(cx);
        let ids: Vec<Id> = self
            .grid
            .row_ids(data.rows.as_ref()?)
            .into_iter()
            .filter(|id| self.grid.ticked.contains(id))
            .collect();
        let first = ids.first()?.clone();
        let can = data.can_edit();
        let quick: Vec<Property> = data
            .columns()
            .into_iter()
            .filter(|p| {
                can && matches!(
                    &*p.kind,
                    "status" | "select" | "multi_select" | "person" | "date" | "relation"
                )
            })
            .take(QUICK)
            .cloned()
            .collect();

        let theme = cx.theme();
        let (dim, hover, edge) = (theme.text_secondary, theme.bg_hover, theme.border_strong);
        let (accent, paper, shadow) =
            (theme.accent_text, theme.bg_primary, theme.shadow_popover.clone());
        let line = move || div().flex_none().w(px(1.)).h(px(16.)).mx(px(4.)).bg(edge);

        let buttons = quick.into_iter().map(|property| {
            let (id, rows) = (property.id.clone(), ids.clone());
            div()
                .id(SharedString::from(format!("bulk-{id}")))
                .h(px(28.))
                .flex_none()
                .flex()
                .items_center()
                .gap(px(6.))
                .px(px(8.))
                .rounded(px(4.))
                .cursor_pointer()
                .text_color(dim)
                .hover(move |s| s.bg(hover))
                .child(property_icon(&property).size(px(15.)).color(dim))
                .child(
                    div()
                        .max_w(px(140.))
                        .truncate()
                        .child(SharedString::from(property.name.clone())),
                )
                .on_click(cx.listener(move |this, event: &ClickEvent, window, cx| {
                    let place = Place::at(event.position());
                    pickers::open_all(&this.data, &rows, &id, place, None, window, cx);
                }))
        });
        let buttons: Vec<_> = buttons.collect();
        let count = SharedString::from(format!("{} selected", ids.len()));

        let bar = div()
            .max_w_full()
            .h(px(32.))
            .flex()
            .items_center()
            .px(px(4.))
            .rounded(px(6.))
            .bg(paper)
            .shadow(shadow)
            .child(
                div()
                    .flex_none()
                    .px(px(6.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(accent)
                    .child(count),
            )
            .when(!buttons.is_empty(), |this| {
                this.child(line())
                    .child(div().min_w_0().flex().gap(px(1.)).overflow_hidden().children(buttons))
            })
            .when(can, |this| {
                this.child(line()).child(
                    quiet_button("bulk-delete", "Trash2", "Delete", 28., cx)
                        .on_click(cx.listener(|this, _, _, cx| this.delete_ticked(cx))),
                )
            })
            .child(quiet_button("bulk-more", "MoreHorizontal", "More actions", 28., cx).on_click(
                cx.listener(move |this, event: &ClickEvent, window, cx| {
                    this.row_menu(&first, event.position(), window, cx);
                }),
            ))
            .child(quiet_button("bulk-clear", "X", "Clear selection", 28., cx).on_click(
                cx.listener(|this, _, _, cx| {
                    this.grid.ticked.clear();
                    cx.notify();
                }),
            ));
        Some(div().flex().child(bar).into_any_element())
    }
}
