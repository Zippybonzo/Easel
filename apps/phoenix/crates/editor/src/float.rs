//! Puts something beside a place in the page, in the same frame the page is laid out, so a menu
//! never trails behind the text it belongs to.

use crate::line::Lines;
use gpui_kit::{
    AnyElement, App, Bounds, Element, ElementId, GlobalElementId, InspectorElementId, IntoElement,
    LayoutId, Pixels, Point, Position, SharedString, Size, Style, Window, point, px,
};
use phoenix_doc::BlockId;
use std::ops::Range;

/// Room to leave at the window's edges.
const MARGIN: Pixels = px(8.);

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Place {
    /// Part of a block's text; an empty range is a caret.
    Text(BlockId, Range<usize>),
    /// The first line of a block, beside which its handle goes.
    FirstLine(BlockId),
    /// Something that marked itself with [`spot`].
    Spot(SharedString),
}

impl Place {
    pub fn find(&self, lines: &Lines) -> Option<Bounds<Pixels>> {
        match self {
            Self::Text(id, range) if range.is_empty() => lines.caret(id, range.start),
            Self::Text(id, range) => lines.range(id, range.clone()),
            Self::FirstLine(id) => lines.first_line(id),
            Self::Spot(name) => lines.spot(name),
        }
    }
}

/// Where to go if there's room. The other side is next.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Side {
    Below,
    Above,
    /// Beside it, tops level, for a menu's own submenu.
    Right,
    /// To the left of it, middles level.
    Left,
}

fn settle(
    target: Bounds<Pixels>,
    own: Size<Pixels>,
    side: Side,
    gap: Pixels,
    window: Size<Pixels>,
) -> Point<Pixels> {
    let far = point(window.width - own.width - MARGIN, window.height - own.height - MARGIN);
    let above = target.top() - own.height - gap;
    let below = target.bottom() + gap;
    let left = target.left() - own.width - gap;
    let right = target.right() + gap;
    let spare = |after: bool| if after { window.height - target.bottom() } else { target.top() };
    let at = match side {
        Side::Below if below > far.y && spare(false) > spare(true) => point(target.left(), above),
        Side::Below => point(target.left(), below),
        Side::Above if above < MARGIN => point(target.left(), below),
        Side::Above => point(target.left(), above),
        Side::Right if right > far.x && left > MARGIN => point(left, target.top()),
        Side::Right => point(right, target.top()),
        // A handle goes where its block goes, even half out of sight.
        Side::Left => {
            let y = target.top() + (target.size.height - own.height) / 2.;
            return point(left.max(px(0.)), y);
        }
    };
    point(at.x.min(far.x).max(MARGIN), at.y.min(far.y).max(MARGIN))
}

pub(crate) struct Floating {
    pub child: AnyElement,
    pub lines: Lines,
    pub place: Place,
    pub side: Side,
    pub gap: Pixels,
    /// The scroll area it's part of, if it should go when its place is scrolled out of that.
    pub within: Option<Bounds<Pixels>>,
}

impl Element for Floating {
    type RequestLayoutState = LayoutId;
    /// Whether there was anywhere to put it.
    type PrepaintState = bool;

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, LayoutId) {
        let child = self.child.request_layout(window, cx);
        let style = Style { position: Position::Absolute, ..Default::default() };
        (window.request_layout(style, [child], cx), child)
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        child: &mut LayoutId,
        window: &mut Window,
        cx: &mut App,
    ) -> bool {
        let Some(target) = self.place.find(&self.lines) else {
            return false;
        };
        let own = window.layout_bounds(*child);
        let whole = window.viewport_size();
        // What it belongs to has been scrolled away.
        let gone =
            |area: Bounds<Pixels>| target.bottom() <= area.top() || target.top() >= area.bottom();
        if gone(Bounds::new(Point::default(), whole)) || self.within.is_some_and(gone) {
            return false;
        }
        let at = settle(target, own.size, self.side, self.gap, whole);
        let scale = window.scale_factor();
        let whole_pixel = |v: Pixels| px((f32::from(v) * scale).round() / scale);
        let at = point(whole_pixel(at.x), whole_pixel(at.y));
        window.with_element_offset(at - own.origin, |window| self.child.prepaint(window, cx));
        true
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        _: &mut LayoutId,
        shown: &mut bool,
        window: &mut Window,
        cx: &mut App,
    ) {
        if *shown {
            self.child.paint(window, cx);
        }
    }
}

/// Something floating with nothing of a web page showing through it.
pub(crate) fn covering(name: &'static str, child: impl IntoElement) -> AnyElement {
    use gpui_kit::{ParentElement, Styled};
    let child = gpui_kit::div().relative().child(child).child(phoenix_webview::cover(name));
    child.into_any_element()
}

/// Marks where its parent is, for a [`Place::Spot`]. The parent must be `relative`.
pub(crate) fn spot<N: Into<SharedString>>(name: N, lines: &Lines) -> impl IntoElement + use<N> {
    use gpui_kit::Styled;
    let (name, lines) = (name.into(), lines.clone());
    gpui_kit::canvas(move |bounds, _, _| lines.mark_spot(name, bounds), |_, (), _, _| {})
        .absolute()
        .top_0()
        .left_0()
        .size_full()
}

#[cfg(test)]
mod tests {
    use super::*;
    use gpui_kit::size;

    #[test]
    fn stays_in_the_window() {
        let window = size(px(1000.), px(800.));
        let menu = size(px(300.), px(400.));
        let at = |x: f32, y: f32, side| {
            let caret = Bounds::new(point(px(x), px(y)), size(px(2.), px(24.)));
            let at = settle(caret, menu, side, px(4.), window);
            (f32::from(at.x), f32::from(at.y))
        };
        assert_eq!(at(100., 100., Side::Below), (100., 128.));
        // No room below, so above; no room to the right, so further left.
        assert_eq!(at(900., 700., Side::Below), (692., 296.));
        assert_eq!(at(100., 100., Side::Above), (100., 128.));
        assert_eq!(at(100., 100., Side::Right), (106., 100.));
        assert_eq!(at(800., 100., Side::Right), (496., 100.));
    }
}
