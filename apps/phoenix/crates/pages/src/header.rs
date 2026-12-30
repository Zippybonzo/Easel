use crate::cover::{cover, cover_height};
use gpui_kit::{
    AnyElement, App, Entity, IntoElement, ParentElement, Styled, Window, div,
    prelude::FluentBuilder, px,
};
use phoenix_core::store;
use phoenix_databases::Strip;
use phoenix_editor::{Host, PageRef};
use phoenix_ui::page_icon;
use std::cell::RefCell;
use std::rc::Rc;
use std::sync::Arc;

/// Answers the editor's questions about the page around it.
pub struct PageHost {
    pub id: Arc<str>,
    /// A row's properties, once it's known to be one.
    pub strip: Rc<RefCell<Option<Entity<Strip>>>>,
}

const ICON: f32 = 78.;

impl Host for PageHost {
    fn page(&self, id: &str, cx: &App) -> Option<PageRef> {
        let (title, icon) = store(cx).read(cx).known(id)?;
        Some(PageRef { title, icon })
    }

    fn below_title(&self, _: &mut Window, _: &mut App) -> Option<AnyElement> {
        self.strip.borrow().clone().map(IntoElement::into_any_element)
    }

    fn header(&self, window: &mut Window, cx: &mut App) -> AnyElement {
        let page = store(cx).read(cx).page(&self.id).map(|open| open.page.clone());
        let Some(page) = page else {
            return div().h(px(ROOM_ABOVE + 72. + ICON + BELOW_ICON)).into_any_element();
        };
        let height = cover_height(&page, window);
        let small_top = if page.icon_json.is_some() { 72. } else { 88. };
        div()
            .when_some(page.cover_json.as_ref().zip(height), |this, (value, height)| {
                this.child(cover(value, height, window, cx))
            })
            .child(
                div()
                    .w_full()
                    .mx_auto()
                    .px(px(96.))
                    .when(!page.full_width && !is_database(&page.kind), |this| this.max_w(px(900.)))
                    .map(|this| match (height, page.icon_json.is_some()) {
                        // The icon sits across the cover's edge.
                        (Some(_), true) => this.mt(px(-38.)).relative(),
                        (Some(_), false) => this.pt(px(32.)),
                        (None, _) => this.pt(px(ROOM_ABOVE + small_top)),
                    })
                    .when_some(page.icon_json.as_ref(), |this, icon| {
                        this.child(div().ml(px(-2.)).mb(px(12.)).child(page_icon(
                            Some(icon),
                            "FileText",
                            px(ICON),
                        )))
                    })
                    // Where the web app shows "Add icon" and "Add cover" on hover.
                    .child(div().h(px(32.))),
            )
            .into_any_element()
    }
}

/// A page that's all database takes the whole width, whatever it's set to.
pub fn is_database(kind: &str) -> bool {
    !matches!(kind, "page" | "")
}

/// The top bar's height, which a page without a cover starts below.
pub const ROOM_ABOVE: f32 = 45.;
const BELOW_ICON: f32 = 44.;
