//! Dragging the rows of a short list into another order. The list is drawn in the new order
//! while a row is held, so what you see is what letting go keeps.

use gpui_kit::{
    Bounds, Context, DragMoveEvent, Empty, Entity, IntoElement, Pixels, Render, Window,
};
use phoenix_model::database::Id;

/// What's being dragged, and in which list.
#[derive(Clone)]
pub struct Held {
    pub list: &'static str,
    pub id: Id,
}

/// The row itself moves, so nothing follows the pointer.
impl Render for Held {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        Empty
    }
}

#[derive(Default)]
pub struct Order {
    moving: Option<(Id, Vec<Id>)>,
    /// Kept until the list itself says the same, so it doesn't jump back while it's saved.
    dropped: Option<Vec<Id>>,
}

impl Order {
    pub fn is_held(&self, id: &Id) -> bool {
        self.moving.as_ref().is_some_and(|(held, _)| held == id)
    }

    /// Puts the list in the order it shows in.
    pub fn arrange<T>(&mut self, items: &mut [T], id: impl Fn(&T) -> &Id) {
        if self.dropped.as_ref().is_some_and(|order| order.iter().eq(items.iter().map(&id))) {
            self.dropped = None;
        }
        let order = self.moving.as_ref().map(|(_, order)| order).or(self.dropped.as_ref());
        if let Some(order) = order {
            let place = |item: &T| order.iter().position(|one| one == id(item));
            items.sort_by_key(|item| place(item).unwrap_or(usize::MAX));
        }
    }

    /// The pointer moved to `at` in the list. `true` if that changes the order.
    pub fn drag(&mut self, id: &Id, now: Vec<Id>, at: usize) -> bool {
        let (_, order) = self.moving.get_or_insert_with(|| (id.clone(), now));
        let Some(from) = order.iter().position(|one| one == id) else {
            return false;
        };
        let to = at.min(order.len() - 1);
        if from == to {
            return false;
        }
        let row = order.remove(from);
        order.insert(to, row);
        true
    }

    /// Let go: the new order.
    pub fn drop(&mut self) -> Option<Vec<Id>> {
        let (_, order) = self.moving.take()?;
        self.dropped = Some(order.clone());
        Some(order)
    }

    /// The drag ended somewhere it couldn't be dropped.
    pub fn forget_held(&mut self) -> bool {
        self.moving.take().is_some()
    }
}

/// Which row of a list of equally tall ones the pointer is over.
pub fn row_at(event: &DragMoveEvent<Held>, height: Pixels) -> Option<usize> {
    let Bounds { origin, size } = event.bounds;
    if size.height <= gpui_kit::px(0.) {
        return None;
    }
    Some(((event.event.position.y - origin.y).max(gpui_kit::px(0.)) / height) as usize)
}

pub fn ghost(held: &Held, cx: &mut gpui_kit::App) -> Entity<Held> {
    use gpui_kit::AppContext;
    let held = held.clone();
    cx.new(|_| held)
}
