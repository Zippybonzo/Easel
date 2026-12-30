//! What happens when in the welcome, in seconds from its start.

use super::bird::{self, Pose};
use super::flame::{Bird, Scene};
use super::noise::lerp;

/// The phoenix gathers itself to leave.
pub const LEAVES: f32 = 4.5;
pub const LENGTH: f32 = 6.35;
/// How long someone who skips it waits.
pub const SKIP: f32 = 0.9;

/// Where the welcome is up to.
#[derive(Clone, Copy, Debug)]
pub struct Moment {
    pub time: f32,
    /// When it was told to finish early.
    pub skipped: Option<f32>,
}

/// The icon and the words, which are drawn by GPUI over the fire.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Front {
    pub icon: f32,
    pub icon_scale: f32,
    /// Pixels down from where it rests.
    pub icon_y: f32,
    /// How white-hot the icon is.
    pub icon_heat: f32,
    pub words: f32,
    pub words_y: f32,
}

impl Front {
    pub const NONE: Self =
        Self { icon: 0., icon_scale: 1., icon_y: 0., icon_heat: 0., words: 0., words_y: 0. };
}

impl Moment {
    pub fn done(self) -> bool {
        match self.skipped {
            Some(at) => self.time >= at + SKIP,
            None => self.time >= LENGTH,
        }
    }

    /// How far through burning away it is.
    fn burned(self) -> f32 {
        match self.skipped {
            Some(at) => {
                ease_in(span(self.time, at, at + SKIP)) * 0.7 + 0.3 * span(self.time, at, at + SKIP)
            }
            None => {
                let t = span(self.time, LEAVES + 0.62, LENGTH - 0.25);
                t * 0.45 + t * t * 0.55
            }
        }
    }

    /// Where the phoenix is and how it holds itself. `None` before it rises and once it's gone.
    fn pose(self, t: f32, window: (f32, f32)) -> Option<(Pose, (f32, f32))> {
        let size = size(window);
        let rest = heart(window);
        // Up from below the window, a little past where it settles, and down again.
        let rise = spring(span(t, 0.55, 2.35));
        let below = window.1 - rest.1 + size * 0.75;
        let mut y = rest.1 + below * (1.0 - rise);
        let open = overshoot(span(t, 1.05, 2.15));
        // One great beat as it arrives, then it hangs there breathing.
        let p = span(t, 1.5, 2.65);
        let beat = (p * std::f32::consts::TAU).sin() * (1.0 - p * 0.35) * 0.62;
        let idle = smooth(span(t, 2.4, 3.2)) * (1.0 - smooth(span(t, LEAVES - 0.3, LEAVES)));
        let mut flap = beat + (t * 2.4).sin() * 0.14 * idle;
        y += flap * size * 0.05;
        // Wings up and a dip, then the stroke that carries it away.
        let gather = smooth(span(t, LEAVES, LEAVES + 0.42));
        let stroke = smooth(span(t, LEAVES + 0.42, LEAVES + 0.80));
        flap += gather * 0.80 - stroke * 1.9;
        y += gather * (1.0 - stroke) * size * 0.10;
        let away = span(t, LEAVES + 0.46, LEAVES + 1.25);
        y -= away.powf(1.7) * (rest.1 + size * 1.25);
        let lit = smooth(span(t, 0.6, 1.95));
        let there = t >= 0.6 && away < 1.0 && self.burned() < 1.0;
        there.then_some((Pose { open, flap, lit, time: t }, (rest.0, y)))
    }

    /// `since` is when the last frame was: whatever moved far in between is drawn on the way too,
    /// or a fast wing leaves a row of copies behind it.
    pub fn scene(self, since: f32, window: (f32, f32)) -> Scene {
        let t = self.time;
        let since = since.clamp(t - 0.05, t);
        let reach = |(pose, heart): (Pose, (f32, f32))| (pose.flap + pose.open * 1.6, heart.1);
        let steps = match (self.pose(since, window), self.pose(t, window)) {
            (Some(from), Some(to)) => {
                let (a, b) = (reach(from), reach(to));
                let far = (a.0 - b.0).abs() * size(window) * 0.8 + (a.1 - b.1).abs();
                (far / 9.0).ceil().clamp(1.0, 5.0) as usize
            }
            _ => 1,
        };
        let poses = (1..=steps)
            .filter_map(|i| self.pose(lerp(since, t, i as f32 / steps as f32), window))
            .map(|(pose, heart)| Bird { strands: bird::strands(pose), heart })
            .collect();
        let fade = match self.skipped {
            Some(at) => 1.0 - smooth(span(t, at + SKIP * 0.72, at + SKIP)),
            None => 1.0 - smooth(span(t, LENGTH - 0.45, LENGTH)),
        };
        let catching = span(t, 0.0, 1.05);
        let gather = smooth(span(t, LEAVES, LEAVES + 0.42));
        let away = span(t, LEAVES + 0.46, LEAVES + 1.25);
        Scene {
            veil: 0.955 * smooth(span(t, 0.0, 0.8)),
            edge: catching * catching * (3.0 - 2.0 * catching),
            edge_heat: lerp(1.35, 1.0, smooth(span(t, 0.9, 2.2))) * (1.0 + 0.06 * (t * 3.1).sin())
                + 0.35 * gather * (1.0 - away),
            poses,
            size: size(window),
            hush: self.front(window).words,
            words: words(window),
            burned: self.burned(),
            opacity: fade,
            time: t,
        }
    }

    pub fn front(self, window: (f32, f32)) -> Front {
        let t = self.time;
        let size = size(window);
        let (land, words) = (span(t, 1.75, 2.35), smooth(span(t, 2.3, 2.85)));
        let gather = smooth(span(t, LEAVES, LEAVES + 0.42));
        let away = span(t, LEAVES + 0.46, LEAVES + 1.25);
        let skip = self.skipped.map_or(0.0, |at| smooth(span(t, at, at + 0.3)));
        let leaving = smooth(span(t, LEAVES + 0.05, LEAVES + 0.4));
        Front {
            icon: smooth(span(t, 1.75, 2.0)) * (1.0 - skip) * (1.0 - smooth(span(away, 0.75, 1.0))),
            icon_scale: lerp(0.55, 1.0, overshoot(land))
                * (1.0 - 0.10 * gather)
                * (1.0 - 0.15 * skip),
            icon_y: (1.0 - smooth(land)) * size * 0.16 + gather * (1.0 - away) * size * 0.10
                - away.powf(1.7) * (heart(window).1 + size * 1.25),
            icon_heat: (1.0 - smooth(span(t, 1.85, 2.7))).max(gather * 0.72),
            words: words * (1.0 - skip) * (1.0 - leaving),
            words_y: (1.0 - ease_out(span(t, 2.3, 3.0))) * 18.0,
        }
    }
}

/// How big one of the phoenix's units is, in pixels.
pub fn size((width, height): (f32, f32)) -> f32 {
    (width * 0.325).min(height * 0.445).min(560.0)
}

pub fn heart((width, height): (f32, f32)) -> (f32, f32) {
    (width / 2.0, height * 0.455)
}

/// The middle of the words.
pub fn words(window: (f32, f32)) -> (f32, f32) {
    let (x, y) = heart(window);
    (x, y + size(window) * 0.40)
}

fn span(t: f32, from: f32, to: f32) -> f32 {
    ((t - from) / (to - from)).clamp(0.0, 1.0)
}

fn smooth(t: f32) -> f32 {
    t * t * (3.0 - 2.0 * t)
}

fn ease_in(t: f32) -> f32 {
    t * t
}

fn ease_out(t: f32) -> f32 {
    1.0 - (1.0 - t).powi(3)
}

/// Arrives, goes a little too far, and settles.
fn overshoot(t: f32) -> f32 {
    let u = t - 1.0;
    1.0 + 2.3 * u * u * u + 1.3 * u * u
}

/// The same, softer, for something heavy.
fn spring(t: f32) -> f32 {
    let u = t - 1.0;
    1.0 + 1.75 * u * u * u + 0.75 * u * u
}
