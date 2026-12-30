//! The phoenix: a skeleton that opens its wings and beats them, dressed in feathers. Everything is
//! in the bird's own units, with its heart at the origin, y going down and its wings reaching
//! about one unit to either side.

use super::noise::{Random, lerp};
use std::f32::consts::{PI, TAU};

type Point = (f32, f32);

/// A feather, or anything else long and burning: a curve with a width along it.
pub struct Strand {
    pub curve: [Point; 4],
    /// Half its width at its widest.
    pub width: f32,
    pub shape: Shape,
    pub heat: f32,
    /// How far along it the fire has got, from 0 to 1 (and a little over, to finish the tip).
    pub lit: f32,
    /// Moves its flames apart from its neighbours'.
    pub seed: f32,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Shape {
    /// Narrow at the root, widest two thirds along, with a soft tip.
    Feather,
    /// The hard front edge of a wing: thin and hot.
    Bone,
    /// A long tail feather that ends in an eye.
    Plume,
    /// Solid: the body, neck and beak.
    Flesh,
}

#[derive(Clone, Copy, Debug)]
pub struct Pose {
    /// 0 with its wings wrapped down around it, 1 spread wide.
    pub open: f32,
    /// Wings raised (1) or driven down (-1).
    pub flap: f32,
    /// How much of it has caught fire.
    pub lit: f32,
    /// Seconds, for the parts that never keep still.
    pub time: f32,
}

fn along(from: Point, angle: f32, length: f32) -> Point {
    (from.0 + angle.cos() * length, from.1 - angle.sin() * length)
}

fn mix(a: Point, b: Point, t: f32) -> Point {
    (lerp(a.0, b.0, t), lerp(a.1, b.1, t))
}

/// Degrees, counted up from pointing outwards.
fn deg(folded: f32, spread: f32, open: f32) -> f32 {
    lerp(folded, spread, open) * PI / 180.0
}

pub fn strands(pose: Pose) -> Vec<Strand> {
    let mut out = Vec::with_capacity(96);
    tail(pose, &mut out);
    for side in [-1.0, 1.0] {
        wing(pose, side, &mut out);
    }
    body(pose, &mut out);
    out
}

fn wing(pose: Pose, side: f32, out: &mut Vec<Strand>) {
    let mut random = Random::new(if side < 0.0 { 11 } else { 47 });
    let (open, flap) = (pose.open, pose.flap);
    // The far end of a wing trails the near end, so a beat travels along it.
    let shoulder = (0.09, -0.06);
    let a1 = deg(-62.0, 38.0, open) + flap * 0.42;
    let a2 = deg(-86.0, 14.0, open) + flap * 0.55;
    let a3 = deg(-96.0, 58.0, open) + flap * 0.30;
    let elbow = along(shoulder, a1, 0.30);
    let wrist = along(elbow, a2, 0.34);
    let tip = along(wrist, a3, 0.27);
    let mut push = |curve: [Point; 4], width, shape, heat, delay: f32, random: &mut Random| {
        let lit = ((pose.lit * 1.9 - delay) / 0.9).clamp(0.0, 1.15);
        if lit > 0.0 {
            out.push(Strand {
                curve: curve.map(|(x, y)| (x * side, y)),
                width,
                shape,
                heat,
                lit,
                seed: random.unit() * 200.0,
            });
        }
    };
    let sway = |i: f32, much: f32| (pose.time * 2.1 + i * 0.55 + side * 0.4).sin() * much;

    // Three layers, back to front: flight feathers, then two rows of shorter ones over them.
    let rows: [(usize, f32, f32, f32, f32); 3] =
        [(17, 1.0, 0.034, 0.72, 0.0), (13, 0.56, 0.030, 0.62, 0.12), (9, 0.30, 0.026, 0.55, 0.2)];
    for (row, (count, reach, width, heat, delay)) in rows.into_iter().enumerate() {
        for i in 0..count {
            let t = (i as f32 + 0.3 + row as f32 * 0.2) / count as f32;
            // Where along the bones it grows from, and which way it points.
            let root = if t < 0.36 {
                mix(shoulder, elbow, t / 0.36)
            } else if t < 0.74 {
                mix(elbow, wrist, (t - 0.36) / 0.38)
            } else {
                mix(wrist, tip, (t - 0.74) / 0.26)
            };
            let fan = t.powf(1.35);
            let spread = lerp(-104.0, 52.0, fan);
            let angle = deg(-97.0 + 10.0 * t, spread, open)
                + flap * lerp(0.10, 0.34, t)
                + sway(i as f32, 0.022 + 0.02 * t);
            let long = lerp(0.30, 0.66, (t * 1.25).min(1.0).powf(1.2)) * lerp(1.0, 0.86, t * t);
            let length = long * reach * lerp(0.75, 1.0, open) * random.between(0.94, 1.06);
            // Feathers bend away from the beat, and always droop a little outwards.
            let bend = lerp(0.10, 0.34, t) * open - flap * 0.30 + sway(i as f32 + 9.0, 0.05);
            let one = along(root, angle + bend * 0.2, length * 0.34);
            let two = along(one, angle - bend * 0.25, length * 0.33);
            let end = along(two, angle - bend, length * 0.36);
            push([root, one, two, end], width, Shape::Feather, heat, delay + 0.75 * t, &mut random);
        }
    }
    let front =
        [shoulder, mix(shoulder, elbow, 1.15), mix(elbow, wrist, 0.95), mix(wrist, tip, 1.1)];
    push(front, 0.022, Shape::Bone, 1.0, 0.0, &mut random);
}

fn body(pose: Pose, out: &mut Vec<Strand>) {
    let lit = |delay: f32| ((pose.lit * 1.9 - delay) / 0.7).clamp(0.0, 1.15);
    let nod = (pose.time * 1.3).sin() * 0.008 + pose.flap * 0.015;
    let mut push = |curve: [Point; 4], width: f32, shape, heat, delay: f32, seed: f32| {
        let lit = lit(delay);
        if lit > 0.0 {
            out.push(Strand { curve, width, shape, heat, lit, seed });
        }
    };
    // Chest, from the tail's root up into an S of a neck, and a head looking to one side.
    push(
        [(0.0, 0.34), (-0.01, 0.16), (0.0, 0.0), (0.0, -0.17)],
        0.115,
        Shape::Flesh,
        0.50,
        0.0,
        3.0,
    );
    // The head turns to look the way the beak points.
    let crown = -0.47 + nod;
    push(
        [(0.0, -0.10), (-0.075, -0.23), (-0.085, -0.38 + nod), (0.005, crown + 0.02)],
        0.052,
        Shape::Flesh,
        0.85,
        0.1,
        31.0,
    );
    push(
        [
            (-0.055, crown + 0.035),
            (-0.02, crown - 0.022),
            (0.045, crown - 0.022),
            (0.085, crown + 0.022),
        ],
        0.046,
        Shape::Bone,
        0.95,
        0.3,
        57.0,
    );
    // The beak, hooked.
    push(
        [
            (0.055, crown + 0.004),
            (0.115, crown - 0.004),
            (0.155, crown + 0.012),
            (0.158, crown + 0.070),
        ],
        0.019,
        Shape::Bone,
        1.25,
        0.4,
        71.0,
    );
    // The crest streams back from the crown, longest at the front.
    for i in 0..4 {
        let f = i as f32;
        let sway = (pose.time * 2.6 + f * 0.8).sin() * 0.016;
        let from = (0.022 - 0.024 * f, crown - 0.022 + 0.010 * f);
        let long = 1.0 - 0.16 * f;
        push(
            [
                from,
                (from.0 - 0.035, from.1 - 0.115 * long),
                (from.0 - 0.115, from.1 - 0.170 * long + 0.045 * f + sway),
                (from.0 - 0.225 * long, from.1 - 0.125 * long + 0.075 * f + sway * 2.0),
            ],
            0.017,
            Shape::Plume,
            0.95,
            0.45 + 0.06 * f,
            90.0 + f * 13.0,
        );
    }
}

fn tail(pose: Pose, out: &mut Vec<Strand>) {
    const COUNT: usize = 9;
    for i in 0..COUNT {
        // From -1 on the left to 1 on the right.
        let across = i as f32 / (COUNT - 1) as f32 * 2.0 - 1.0;
        let middle = 1.0 - across.abs();
        let wave = |phase: f32| (pose.time * 1.9 - phase + i as f32 * 1.7).sin();
        let spread = lerp(0.25, 1.0, pose.open) * (1.0 - pose.flap * 0.10);
        let length = lerp(0.62, 0.92, middle.powf(0.7)) * (1.0 + pose.flap * 0.03);
        let root = (across * 0.045, 0.26);
        let x = across * spread;
        let curve = [
            root,
            (x * 0.10 + wave(0.0) * 0.010, 0.26 + length * 0.34),
            (x * 0.42 + wave(1.0) * 0.030, 0.26 + length * 0.66),
            (
                x * 0.62 + across.signum() * 0.05 * spread * across.abs() + wave(2.0) * 0.050,
                0.26 + length * lerp(0.86, 1.0, middle),
            ),
        ];
        let lit = ((pose.lit * 1.9 - 0.25 - 0.25 * across.abs()) / 0.9).clamp(0.0, 1.15);
        if lit > 0.0 {
            out.push(Strand {
                curve,
                width: 0.034,
                shape: Shape::Plume,
                heat: 0.80,
                lit,
                seed: (i as f32 * 37.0) % (TAU * 30.0),
            });
        }
    }
}
