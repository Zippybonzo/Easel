//! A box as tall as everything in it, that only makes what's on screen. Rows, cards and columns
//! all sit in one of these, so ten thousand of them cost what thirty do.

use gpui_kit::{
    AnyElement, App, AvailableSpace, Bounds, Element, ElementId, GlobalElementId,
    InspectorElementId, IntoElement, LayoutId, Pixels, Point, Size, Style, Window, bounds, point,
    px, relative, size,
};

/// One thing in the box, where it goes measured from the box's corner. Later ones are on top.
pub struct Tile {
    pub at: Bounds<Pixels>,
    pub element: AnyElement,
}

impl Tile {
    pub fn new(x: f32, y: f32, width: f32, height: f32, element: impl IntoElement) -> Self {
        Self {
            at: bounds(point(px(x), px(y)), size(px(width), px(height))),
            element: element.into_any_element(),
        }
    }
}

/// What's on screen, measured from the box's corner.
#[derive(Clone, Copy, Debug)]
pub struct Seen {
    pub left: f32,
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
    /// Where the box's corner is in the window.
    pub origin: Point<Pixels>,
}

pub struct Tiles {
    width: Option<Pixels>,
    height: Pixels,
    draw: Option<Box<dyn FnOnce(Seen, &mut Window, &mut App) -> Vec<Tile>>>,
}

/// `width` is `None` for as wide as there's room for.
pub fn tiles(
    width: Option<f32>,
    height: f32,
    draw: impl FnOnce(Seen, &mut Window, &mut App) -> Vec<Tile> + 'static,
) -> Tiles {
    Tiles { width: width.map(px), height: px(height), draw: Some(Box::new(draw)) }
}

impl Element for Tiles {
    type RequestLayoutState = ();
    type PrepaintState = Vec<Tile>;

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
    ) -> (LayoutId, ()) {
        let mut style = Style::default();
        style.size = Size {
            width: self.width.map_or_else(|| relative(1.).into(), Into::into),
            height: self.height.into(),
        };
        style.flex_shrink = 0.;
        (window.request_layout(style, [], cx), ())
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        at: Bounds<Pixels>,
        (): &mut (),
        window: &mut Window,
        cx: &mut App,
    ) -> Vec<Tile> {
        let Some(draw) = self.draw.take() else {
            return Vec::new();
        };
        let mask = window.content_mask().bounds.intersect(&at);
        let seen = Seen {
            left: f32::from(mask.left() - at.left()),
            top: f32::from(mask.top() - at.top()),
            right: f32::from(mask.right() - at.left()),
            bottom: f32::from(mask.bottom() - at.top()),
            origin: at.origin,
        };
        let mut drawn = draw(seen, window, cx);
        for tile in &mut drawn {
            let room = tile.at.size.map(AvailableSpace::Definite);
            tile.element.layout_as_root(room, window, cx);
            tile.element.prepaint_at(at.origin + tile.at.origin, window, cx);
        }
        drawn
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        (): &mut (),
        drawn: &mut Vec<Tile>,
        window: &mut Window,
        cx: &mut App,
    ) {
        for tile in drawn {
            tile.element.paint(window, cx);
        }
    }
}

/// Where each of a run of things starts, and where the last one ends.
#[derive(Clone, Debug, Default)]
pub struct Offsets(Vec<f32>);

impl Offsets {
    pub fn new(sizes: impl IntoIterator<Item = f32>) -> Self {
        let mut at = 0.;
        let mut starts = vec![0.];
        for size in sizes {
            at += size;
            starts.push(at);
        }
        Self(starts)
    }

    pub fn len(&self) -> usize {
        self.0.len().saturating_sub(1)
    }

    pub fn total(&self) -> f32 {
        self.0.last().copied().unwrap_or(0.)
    }

    pub fn start(&self, ix: usize) -> f32 {
        self.0.get(ix).copied().unwrap_or_else(|| self.total())
    }

    pub fn size(&self, ix: usize) -> f32 {
        self.start(ix + 1) - self.start(ix)
    }

    /// The one that covers `at`, or the nearest end.
    pub fn at(&self, at: f32) -> usize {
        self.0.partition_point(|start| *start <= at).saturating_sub(1).min(self.len().max(1) - 1)
    }

    /// Those that show at all between two places.
    pub fn between(&self, from: f32, to: f32) -> std::ops::Range<usize> {
        if self.len() == 0 || to <= 0. || from >= self.total() || to <= from {
            return 0..0;
        }
        let first = self.at(from.max(0.));
        let last = self.0.partition_point(|start| *start < to).min(self.len());
        first..last.max(first)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_what_shows() {
        let rows = Offsets::new([10., 20., 30.]);
        assert_eq!((rows.len(), rows.total(), rows.size(1)), (3, 60., 20.));
        assert_eq!((rows.at(-5.), rows.at(0.), rows.at(10.), rows.at(99.)), (0, 0, 1, 2));
        assert_eq!(rows.between(0., 10.), 0..1);
        assert_eq!(rows.between(9., 31.), 0..3);
        assert_eq!(rows.between(30., 60.), 2..3);
        assert_eq!(rows.between(70., 90.), 0..0);
        assert_eq!(rows.between(-30., -5.), 0..0);
        assert_eq!(Offsets::default().between(0., 10.), 0..0);
    }
}
