//! Dragging pages about the tree, and sections into a different order.

use super::{Row, Sidebar};
use gpui_kit::{
    AppContext, Context, Div, DragMoveEvent, InteractiveElement, IntoElement, ParentElement,
    Pixels, Point, Render, SharedString, Stateful, StatefulInteractiveElement, Styled, Task,
    Window, div, px,
};
use phoenix_actions::move_page;
use phoenix_core::Parent;
use phoenix_model::SidebarNode;
use phoenix_ui::ActiveTheme;
use std::sync::Arc;
use std::time::Duration;

/// How long a closed row waits under a dragged page before it opens.
const SPRING: Duration = Duration::from_millis(600);

#[derive(Clone)]
pub struct DragPage {
    id: Arc<str>,
    title: SharedString,
}

#[derive(Clone)]
pub struct DragSection {
    id: Arc<str>,
    title: SharedString,
}

/// Which part of a row the pointer is over.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Zone {
    Before,
    After,
    Inside,
}

/// A row that takes a dropped page inside it.
#[derive(Clone, Copy)]
pub enum Onto {
    Space,
    Section,
}

pub struct Drag {
    /// What the pointer is over: the row's id, the section it's listed under, and where on it.
    at: Option<(Arc<str>, Arc<str>, Zone)>,
    spring: Task<()>,
}

impl Default for Drag {
    fn default() -> Self {
        Self { at: None, spring: Task::ready(()) }
    }
}

impl Drag {
    pub fn over(&self, id: &Arc<str>) -> Option<Zone> {
        let (at, section, zone) = self.at.as_ref()?;
        (at == id && section == id).then_some(*zone)
    }

    /// A page can be listed twice, so its row is known by its section too.
    pub fn over_in(&self, id: &Arc<str>, section: &Arc<str>) -> Option<Zone> {
        let (at, within, zone) = self.at.as_ref()?;
        (at == id && within == section).then_some(*zone)
    }
}

/// What follows the pointer.
struct Ghost {
    title: SharedString,
    from: Point<Pixels>,
}

impl Render for Ghost {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        div().pl(self.from.x + px(12.)).pt(self.from.y - px(6.)).child(
            div()
                .max_w(px(220.))
                .px(px(8.))
                .py(px(4.))
                .rounded(px(6.))
                .bg(theme.bg_primary)
                .shadow(theme.shadow_popover.clone())
                .font_family(theme.sans())
                .text_size(px(13.))
                .text_color(theme.text_primary)
                .truncate()
                .child(self.title.clone()),
        )
    }
}

impl Sidebar {
    pub(super) fn end_drag(&mut self, cx: &mut Context<Self>) {
        self.drag.spring = Task::ready(());
        if self.drag.at.take().is_some() {
            cx.notify();
        }
    }

    /// Notes what a drag is over, or forgets it if it was this row and no longer is.
    fn hover_drag(
        &mut self,
        id: &Arc<str>,
        section: &Arc<str>,
        zone: Option<Zone>,
        opens: bool,
        cx: &mut Context<Self>,
    ) {
        let was = self.drag.at.as_ref();
        let here = was.is_some_and(|(at, within, _)| at == id && within == section);
        match zone {
            Some(zone) if !here || was.is_some_and(|(.., had)| *had != zone) => {
                self.drag.at = Some((id.clone(), section.clone(), zone));
                self.drag.spring = Task::ready(());
                if opens && zone == Zone::Inside {
                    let id = id.clone();
                    self.drag.spring = cx.spawn(async move |this, cx| {
                        cx.background_executor().timer(SPRING).await;
                        let _ = this.update(cx, |this, cx| {
                            this.unfolded.insert(id);
                            this.keep_folds(cx);
                            this.lay_out(cx);
                        });
                    });
                }
                cx.notify();
            }
            None if here => self.end_drag(cx),
            _ => {}
        }
    }

    /// A teamspace's row, which a dragged page can go inside.
    pub(super) fn target(
        &self,
        row: Stateful<Div>,
        id: Arc<str>,
        onto: Onto,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let (over, dropped) = (id.clone(), id);
        row.on_drag_move(cx.listener(move |this, event: &DragMoveEvent<DragPage>, _, cx| {
            let inside = event.bounds.contains(&event.event.position);
            this.hover_drag(&over, &over, inside.then_some(Zone::Inside), false, cx);
        }))
        .on_drop(cx.listener(move |this, page: &DragPage, _, cx| {
            this.end_drag(cx);
            match onto {
                Onto::Space => {
                    move_page(&page.id, Parent::Teamspace(dropped.clone()), None, cx);
                }
                Onto::Section => this.drop_on_section(&page.id, &dropped, None, cx),
            }
        }))
    }

    /// A section's title: it can be dragged, have another dropped on it, and take pages.
    pub(super) fn section_drag(
        &self,
        row: Stateful<Div>,
        id: Arc<str>,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let title = self.rows.iter().find_map(|row| match row {
            Row::Header(have, title) if *have == id => Some(title.clone()),
            _ => None,
        });
        let drag = DragSection { id: id.clone(), title: title.unwrap_or_default() };
        let onto = id.clone();
        let row = row
            .on_drag(drag, |drag, from, _, cx| {
                let title = drag.title.clone();
                cx.new(|_| Ghost { title, from })
            })
            .drag_over::<DragSection>(|style, _, _, cx| style.bg(cx.theme().accent_bg))
            .on_drop(cx.listener(move |this, section: &DragSection, _, cx| {
                this.store.update(cx, |store, cx| {
                    let layout = this.layout(store.prefs()).map(|layout| layout.id.clone());
                    store.change_prefs(
                        |prefs| {
                            if let Some(layout) = layout.and_then(|id| prefs.preset_mut(&id)) {
                                layout.shift(&section.id, &onto);
                            }
                        },
                        cx,
                    );
                });
            }));
        let takes = matches!(&*id, "private" | "favorites") || id.starts_with("section:");
        if takes { self.target(row, id, Onto::Section, cx) } else { row }
    }

    pub(super) fn page_drag(
        &self,
        row: Stateful<Div>,
        node: SidebarNode,
        section: Arc<str>,
        closed: bool,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let drag = DragPage { id: node.id.clone(), title: node.name().0.into() };
        let row = row.on_drag(drag, |drag, from, _, cx| {
            let title = drag.title.clone();
            cx.new(|_| Ghost { title, from })
        });
        // Where it's been says nothing about where things go.
        if &*section == "recents" {
            return row;
        }
        let (id, within) = (node.id.clone(), section.clone());
        let own = section.starts_with("section:") || &*section == "favorites";
        row.on_drag_move(cx.listener(move |this, event: &DragMoveEvent<DragPage>, _, cx| {
            let (bounds, at) = (event.bounds, event.event.position);
            let zone = bounds.contains(&at).then(|| {
                let down = f32::from(at.y - bounds.top()) / f32::from(bounds.size.height);
                match down {
                    // In a section of shortcuts there's only an order.
                    _ if own && down < 0.5 => Zone::Before,
                    _ if own => Zone::After,
                    _ if down < 0.28 => Zone::Before,
                    _ if down > 0.72 => Zone::After,
                    _ => Zone::Inside,
                }
            });
            this.hover_drag(&id, &within, zone, closed, cx);
        }))
        .on_drop(cx.listener(move |this, page: &DragPage, _, cx| {
            let zone = this.drag.over_in(&node.id, &section);
            this.end_drag(cx);
            if let Some(zone) = zone {
                this.drop_on_page(&page.id, &node, &section, zone, cx);
            }
        }))
    }

    fn drop_on_section(
        &mut self,
        page: &Arc<str>,
        section: &Arc<str>,
        before: Option<&Arc<str>>,
        cx: &mut Context<Self>,
    ) {
        match &**section {
            "private" => move_page(page, Parent::Private, None, cx),
            "favorites" => {
                if !self.store.read(cx).is_favorite(page) {
                    let node = phoenix_actions::page_ref(page, cx);
                    phoenix_actions::toggle_favorite(&node, cx);
                }
            }
            _ => {
                let entry = format!("page:{page}");
                let before = before.map(|id| format!("page:{id}"));
                self.store.update(cx, |store, cx| {
                    store.change_prefs(
                        |prefs| prefs.place(&entry, Some(section), before.as_deref(), None),
                        cx,
                    );
                });
                self.lay_out(cx);
            }
        }
    }

    fn drop_on_page(
        &mut self,
        page: &Arc<str>,
        onto: &SidebarNode,
        section: &Arc<str>,
        zone: Zone,
        cx: &mut Context<Self>,
    ) {
        if *page == onto.id {
            return;
        }
        if section.starts_with("section:") || &**section == "favorites" {
            let before = match zone {
                Zone::After => {
                    let entry = format!("page:{}", onto.id);
                    let prefs = self.store.read(cx).prefs();
                    let list = prefs.placements.get(&**section);
                    list.and_then(|list| list.iter().skip_while(|have| ***have != *entry).nth(1))
                        .and_then(|next| next.strip_prefix("page:").map(Arc::<str>::from))
                }
                _ => Some(onto.id.clone()),
            };
            return self.drop_on_section(page, section, before.as_ref(), cx);
        }
        let store = self.store.read(cx);
        // Not into itself.
        if store.way_to(&onto.id).contains(page) {
            return;
        }
        if zone == Zone::Inside {
            return move_page(page, Parent::inside(onto), None, cx);
        }
        // The row's own node knows where it sits; a copy of it under Favourites may not.
        let parent = Parent::of(onto).or_else(|| store.node(&onto.id).and_then(Parent::of));
        let Some(parent) = parent else {
            return;
        };
        let at = store.inside(&parent).and_then(|list| {
            list.iter().filter(|node| node.id != *page).position(|node| node.id == onto.id)
        });
        let index = at.map(|at| if zone == Zone::After { at + 1 } else { at });
        move_page(page, parent, index, cx);
    }
}
