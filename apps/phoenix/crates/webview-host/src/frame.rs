//! The window a webview is put in: as big as the part of its box that shows, so whatever is
//! outside the scroll area is cut off, with holes where something of ours is drawn over it.

#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "linux")]
mod x11;

#[cfg(target_os = "macos")]
pub use mac::Frame;
#[cfg(target_os = "windows")]
pub use windows::Frame;
#[cfg(target_os = "linux")]
pub use x11::Frame;

/// An area in whole pixels: x, y, width and height.
#[cfg(not(target_os = "macos"))]
fn pixels(area: &crate::Area, scale: f32) -> (i32, i32, i32, i32) {
    let (x, y) = ((area.x * scale).round(), (area.y * scale).round());
    let right = ((area.x + area.width) * scale).round();
    let bottom = ((area.y + area.height) * scale).round();
    (x as i32, y as i32, (right - x) as i32, (bottom - y) as i32)
}

/// What's left of an area without the holes in it, as areas that don't overlap.
#[cfg(any(target_os = "macos", test))]
fn without(whole: &crate::Area, holes: &[crate::Area]) -> Vec<crate::Area> {
    use crate::Area;
    let mut left = vec![*whole];
    for hole in holes {
        left = left
            .into_iter()
            .flat_map(|at| {
                let (right, bottom) = (at.x + at.width, at.y + at.height);
                let (from, to) =
                    (hole.x.clamp(at.x, right), (hole.x + hole.width).clamp(at.x, right));
                let above = hole.y.clamp(at.y, bottom);
                let below = (hole.y + hole.height).clamp(at.y, bottom);
                if from >= to || above >= below {
                    return vec![at];
                }
                vec![
                    Area { height: above - at.y, ..at },
                    Area { y: below, height: bottom - below, ..at },
                    Area { x: at.x, y: above, width: from - at.x, height: below - above },
                    Area { x: to, y: above, width: right - to, height: below - above },
                ]
            })
            .filter(|at| at.width > 0. && at.height > 0.)
            .collect();
    }
    left
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Area;

    #[test]
    fn cuts_holes_that_overlap() {
        let area = |x, y, width, height| Area { x, y, width, height };
        let whole = area(0., 0., 100., 100.);
        let size = |left: Vec<Area>| left.iter().map(|at| at.width * at.height).sum::<f32>();
        assert_eq!(without(&whole, &[]), [whole]);
        assert_eq!(without(&whole, &[area(200., 0., 10., 10.)]), [whole]);
        assert_eq!(size(without(&whole, &[area(10., 10., 20., 20.)])), 9600.);
        let two = [area(10., 10., 20., 20.), area(20., 20., 20., 20.)];
        assert_eq!(size(without(&whole, &two)), 10000. - 700.);
        assert_eq!(size(without(&whole, &[area(-5., -5., 200., 200.)])), 0.);
    }
}
