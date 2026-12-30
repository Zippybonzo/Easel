//! What the screens here share: a column in the middle of the page under the top bar.

use gpui_kit::{
    AnyElement, App, FontWeight, InteractiveElement, IntoElement, ParentElement, SharedString,
    StatefulInteractiveElement, Styled, div, px,
};
use phoenix_ui::{ActiveTheme, IconName, icon, top_bar};

/// The bar, then a title and `body`, scrolling.
pub fn page(
    mark: IconName,
    title: &'static str,
    description: &'static str,
    body: Vec<AnyElement>,
    cx: &App,
) -> impl IntoElement {
    let theme = cx.theme();
    div()
        .size_full()
        .flex()
        .flex_col()
        .bg(theme.bg_primary)
        .child(top_bar(icon(mark), title, cx))
        .child(
            div().id("body").flex_1().min_h_0().overflow_y_scroll().child(
                div()
                    .w_full()
                    .max_w(px(720.))
                    .mx_auto()
                    .px(px(32.))
                    .pb(px(64.))
                    .flex()
                    .flex_col()
                    .child(
                        div()
                            .pt(px(24.))
                            .text_size(px(30.))
                            .line_height(px(36.))
                            .font_weight(FontWeight::BOLD)
                            .text_color(theme.text_primary)
                            .child(title),
                    )
                    .child(
                        div()
                            .pt(px(4.))
                            .pb(px(20.))
                            .text_color(theme.text_secondary)
                            .child(description),
                    )
                    .children(body),
            ),
        )
}

/// A heading over a group of rows.
pub fn heading(text: impl Into<SharedString>, cx: &App) -> AnyElement {
    div()
        .mt(px(20.))
        .pb(px(6.))
        .border_b_1()
        .border_color(cx.theme().border)
        .font_weight(FontWeight::SEMIBOLD)
        .child(text.into())
        .into_any_element()
}

/// A form field: its name over it.
pub fn field(name: &'static str, control: impl IntoElement, cx: &App) -> AnyElement {
    div()
        .pt(px(10.))
        .flex()
        .flex_col()
        .gap(px(4.))
        .child(div().text_size(px(13.)).text_color(cx.theme().text_secondary).child(name))
        .child(control)
        .into_any_element()
}

/// The buttons under a form.
pub fn actions(buttons: Vec<AnyElement>) -> AnyElement {
    div().pt(px(12.)).flex().gap(px(8.)).children(buttons).into_any_element()
}
