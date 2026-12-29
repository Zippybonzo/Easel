//! Fire, worked out pixel by pixel into one picture the size of the window: the glow around the
//! edge, the phoenix, the sparks, and the hole that burns through at the end. GPUI has no shaders
//! of its own to give, so this runs on spare processor cores, a little below the window's
//! resolution, and never on the thread that draws the window.

use super::bird::{Shape, Strand};
use super::noise::{Noise, Random, lerp};

/// What a frame should show. Lengths are fractions of the window's height unless they say pixels.
pub struct Scene {
    /// How far the app behind is hidden.
    pub veil: f32,
    /// How far round the edge has caught, from the middle of the bottom (0) to the top (1).
    pub edge: f32,
    /// How strongly the edge burns.
    pub edge_heat: f32,
    /// The phoenix now, after any poses it passed through since the last frame.
    pub poses: Vec<Bird>,
    /// How big one of the phoenix's units is, in pixels of the window.
    pub size: f32,
    /// How much its fire is held back where the words are, and where that is, in pixels.
    pub hush: f32,
    pub words: (f32, f32),
    /// How far up the window has burned away, from 0 to 1.
    pub burned: f32,
    /// Everything, for a plain fade.
    pub opacity: f32,
    pub time: f32,
}

pub struct Bird {
    pub strands: Vec<Strand>,
    /// Where its heart is, in pixels of the window.
    pub heart: (f32, f32),
}

struct Spark {
    at: (f32, f32),
    speed: (f32, f32),
    age: f32,
    life: f32,
    size: f32,
}

pub struct Fire {
    noise: Noise,
    random: Random,
    ramp: Vec<[f32; 3]>,
    width: usize,
    height: usize,
    /// Pixels of the picture for each of the window's.
    scale: f32,
    heat: Vec<f32>,
    before: Vec<f32>,
    glow: Vec<f32>,
    blur: Vec<f32>,
    /// The same for what changes slowly from place to place: the burning edge, and how the air
    /// moves (across, then up).
    rim: Vec<f32>,
    drift: [Vec<f32>; 2],
    sparks: Vec<Spark>,
    last: Option<f32>,
    owed: f32,
    threads: usize,
}

/// The glow is this much coarser than the fire it comes from.
const COARSE: usize = 6;
/// Glow this faint has no fire near it.
const COLD: f32 = 0.004;
const HOTTEST: f32 = 2.2;

impl Fire {
    pub fn new(threads: usize) -> Self {
        Self {
            noise: Noise::new(0x5EA5E1),
            random: Random::new(0xF1AE),
            ramp: ramp(),
            width: 0,
            height: 0,
            scale: 1.0,
            heat: Vec::new(),
            before: Vec::new(),
            glow: Vec::new(),
            blur: Vec::new(),
            rim: Vec::new(),
            drift: Default::default(),
            sparks: Vec::new(),
            last: None,
            owed: 0.0,
            threads: threads.max(1),
        }
    }

    /// The picture for `scene`, as BGRA rows, and its size. `window` is in the window's pixels
    /// and `scale` is how many of the picture's go to each of them.
    pub fn draw(&mut self, scene: &Scene, window: (f32, f32), scale: f32) -> (Vec<u8>, u32, u32) {
        let width = ((window.0 * scale) as usize).max(16);
        let height = ((window.1 * scale) as usize).max(16);
        if (width, height) != (self.width, self.height) {
            // What's burning carries on at the new size.
            let (was, w, h) = (std::mem::take(&mut self.heat), self.width, self.height);
            let (sx, sy) = (w as f32 / width as f32, h as f32 / height as f32);
            self.heat = if was.is_empty() {
                vec![0.0; width * height]
            } else {
                let cells = (0..height).flat_map(|y| (0..width).map(move |x| (x, y)));
                cells.map(|(x, y)| sample(&was, w, h, x as f32 * sx, y as f32 * sy)).collect()
            };
            (self.width, self.height) = (width, height);
            let coarse = width.div_ceil(COARSE) * height.div_ceil(COARSE);
            self.before = vec![0.0; width * height];
            // Ones, so the next frame doesn't take anywhere for cold.
            self.glow = vec![1.0; coarse];
            self.blur = vec![0.0; coarse];
            self.rim = vec![0.0; coarse];
            self.drift = [vec![0.0; coarse], vec![0.0; coarse]];
        }
        self.scale = scale;
        // A long gap (a busy computer, a dragged window) is a pause, not a leap.
        let dt = (scene.time - self.last.unwrap_or(scene.time)).clamp(0.0, 0.05);
        self.last = Some(scene.time);

        self.stir(scene, window, dt);
        std::mem::swap(&mut self.heat, &mut self.before);
        let mut heat = std::mem::take(&mut self.heat);
        let ribbons: Vec<_> =
            scene.poses.iter().map(|bird| self.ribbons(bird, scene.size)).collect();
        self.in_bands(&mut heat, width, |rows, first| {
            self.carry(rows, first, dt);
            let mut fresh = vec![0.0f32; rows.len()];
            for (bird, ribbons) in scene.poses.iter().zip(&ribbons) {
                fresh.fill(0.0);
                for (strand, ribbon) in bird.strands.iter().zip(ribbons) {
                    self.strand(&mut fresh, first, strand, ribbon, scene);
                }
                // The hotter of the two, not both, so it burns the same at any frame rate.
                for (had, new) in rows.iter_mut().zip(&fresh) {
                    *had = had.max(*new);
                }
            }
        });
        self.heat = heat;
        self.fly(scene, window, dt);
        self.spread_glow();

        let mut out = vec![0u8; width * height * 4];
        self.in_bands(&mut out, width * 4, |rows, first| self.colour(rows, first, scene, window));
        (out, width as u32, height as u32)
    }

    /// Runs `work` on strips of `buffer` at once, each with the number of its first row.
    fn in_bands<T: Send>(
        &self,
        buffer: &mut [T],
        stride: usize,
        work: impl Fn(&mut [T], usize) + Sync,
    ) {
        // More strips than threads, because the middle of the window costs more than its edges.
        let rows = self.height.div_ceil(self.threads * 4).max(1);
        let strips = std::sync::Mutex::new(buffer.chunks_mut(rows * stride).enumerate());
        std::thread::scope(|scope| {
            for _ in 0..self.threads {
                scope.spawn(|| {
                    loop {
                        let next = strips.lock().unwrap_or_else(|e| e.into_inner()).next();
                        let Some((i, strip)) = next else { break };
                        work(strip, i * rows);
                    }
                });
            }
        });
    }

    /// What was burning a moment ago drifts up, twists and cools, which is what makes it fire
    /// rather than a picture of some.
    fn carry(&self, rows: &mut [f32], first: usize, dt: f32) {
        if dt == 0.0 {
            rows.fill(0.0);
            return;
        }
        let (w, h) = (self.width, self.height);
        let cw = w.div_ceil(COARSE);
        let keep = (-dt / 0.17).exp();
        let cool = dt * 0.75;
        let half_rise = 95.0 * self.scale * dt;
        let (mut across, mut up) = (vec![0.0; w], vec![0.0; w]);
        for (row, line) in rows.chunks_mut(w).enumerate() {
            let y = first + row;
            let warm = &self.glow[y / COARSE * cw..][..cw];
            if warm.iter().all(|glow| *glow < COLD) {
                line.fill(0.0);
                continue;
            }
            self.finer(&self.drift[0], y, &mut across);
            self.finer(&self.drift[1], y, &mut up);
            for (cell, line) in line.chunks_mut(COARSE).enumerate() {
                // Nothing was burning anywhere near here.
                if warm[cell] < COLD {
                    line.fill(0.0);
                    continue;
                }
                for (i, out) in line.iter_mut().enumerate() {
                    let x = cell * COARSE + i;
                    let (sx, sy) = (x as f32 - across[x], y as f32 + up[x]);
                    // Two looks a frame's rise apart, or a thin line leaves stripes behind it.
                    let had = 0.5
                        * (sample(&self.before, w, h, sx, sy - half_rise)
                            + sample(&self.before, w, h, sx, sy + half_rise));
                    *out = (had * keep - cool).max(0.0);
                }
            }
        }
    }

    /// Works out the slow parts of a frame, coarsely.
    fn stir(&mut self, scene: &Scene, window: (f32, f32), dt: f32) {
        let (w, h, k, time) = (self.width, self.height, self.scale, scene.time);
        let (cw, ch) = (w.div_ceil(COARSE), h.div_ceil(COARSE));
        let (rise, twist) = (190.0 * k * dt, 330.0 * k * dt);
        let noise = &self.noise;
        let cells = |i: usize| {
            let middle = |c: usize| (c as f32 + 0.5) * COARSE as f32 / k;
            (middle(i % cw), middle(i / cw))
        };
        let air = |i: usize| {
            let (x, y) = cells(i);
            let n = noise.at(x * 0.16, y * 0.16 + time * 26.0);
            let m = noise.at(x * 0.16 + 91.0, y * 0.112 + time * 19.0);
            ((n - 0.5) * twist, rise * (0.4 + 1.2 * m))
        };
        // Each side burns on its own and they add up at the corners, so there's no seam.
        let edge = |i: usize| {
            let (x, y) = cells(i);
            let (dx, dy) = (x / window.0 - 0.5, y / window.1 - 0.5);
            let round = dx.abs().atan2(dy) / std::f32::consts::PI;
            let reached = scene.edge * 1.15 - round - 0.02;
            if reached <= 0.0 {
                return 0.0;
            }
            let broad = noise.at(x * 0.045, y * 0.045 + time * 7.0);
            let tongue = noise.at(x * 0.15 + 70.0, y * 0.10 + time * 24.0);
            let lively = 9.0 + 26.0 * broad + 34.0 * tongue * tongue;
            // Heat rises, so the bottom burns taller than the top.
            let sides = [(x, 0.95), (window.0 - x, 0.95), (window.1 - y, 1.75), (y, 0.75)];
            let burn: f32 = sides
                .into_iter()
                .map(|(side, tall)| {
                    (-side / (lively * tall)).exp() * (0.42 + 0.5 * tongue)
                        + (-side / (95.0 * tall)).exp() * 0.13
                })
                .sum();
            let head = (-reached * reached * 500.0).exp() * (1.0 - scene.edge);
            burn * smooth(reached * 9.0) * (1.0 + head * 1.6) * scene.edge_heat
        };
        let part = (cw * ch).div_ceil(self.threads);
        let [across, up] = &mut self.drift;
        std::thread::scope(|scope| {
            let parts = across.chunks_mut(part).zip(up.chunks_mut(part));
            for (n, ((across, up), rim)) in parts.zip(self.rim.chunks_mut(part)).enumerate() {
                scope.spawn(move || {
                    for i in 0..rim.len() {
                        (across[i], up[i]) = air(n * part + i);
                        rim[i] = edge(n * part + i);
                    }
                });
            }
        });
    }

    /// One of the picture's rows out of something kept coarsely.
    fn finer(&self, coarse: &[f32], y: usize, out: &mut [f32]) {
        let (cw, ch) = (self.width.div_ceil(COARSE), self.height.div_ceil(COARSE));
        let at = ((y as f32 + 0.5) / COARSE as f32 - 0.5).clamp(0.0, (ch - 1) as f32);
        let (above, t) = (at as usize, at.fract());
        let below = (above + 1).min(ch - 1);
        let value = |x: usize| lerp(coarse[above * cw + x], coarse[below * cw + x], t);
        // From the middle of one cell to the middle of the next.
        let mut from = value(0);
        out[..(COARSE / 2).min(self.width)].fill(from);
        for (cell, out) in out[COARSE / 2..].chunks_mut(COARSE).enumerate() {
            let to = value((cell + 1).min(cw - 1));
            for (i, out) in out.iter_mut().enumerate() {
                *out = from + (to - from) * ((i as f32 + 0.5) / COARSE as f32);
            }
            from = to;
        }
    }

    /// Each strand's outline: points down both sides, in the picture's pixels.
    fn ribbons(&self, bird: &Bird, size: f32) -> Vec<Vec<[f32; 4]>> {
        const STEPS: usize = 22;
        let k = self.scale;
        let place =
            |(x, y): (f32, f32)| ((bird.heart.0 + x * size) * k, (bird.heart.1 + y * size) * k);
        bird.strands
            .iter()
            .map(|strand| {
                let c = strand.curve.map(place);
                (0..=STEPS)
                    .map(|i| {
                        let t = i as f32 / STEPS as f32;
                        let s = 1.0 - t;
                        let (a, b, d, e) = (s * s * s, 3.0 * s * s * t, 3.0 * s * t * t, t * t * t);
                        let x = a * c[0].0 + b * c[1].0 + d * c[2].0 + e * c[3].0;
                        let y = a * c[0].1 + b * c[1].1 + d * c[2].1 + e * c[3].1;
                        let (p, q, r) = (3.0 * s * s, 6.0 * s * t, 3.0 * t * t);
                        let dx =
                            p * (c[1].0 - c[0].0) + q * (c[2].0 - c[1].0) + r * (c[3].0 - c[2].0);
                        let dy =
                            p * (c[1].1 - c[0].1) + q * (c[2].1 - c[1].1) + r * (c[3].1 - c[2].1);
                        let long = (dx * dx + dy * dy).sqrt().max(1e-4);
                        let half = strand.width * size * k * girth(strand.shape, t) * LICK;
                        let (nx, ny) = (-dy / long * half, dx / long * half);
                        [x + nx, y + ny, x - nx, y - ny]
                    })
                    .collect()
            })
            .collect()
    }

    fn strand(
        &self,
        rows: &mut [f32],
        first: usize,
        strand: &Strand,
        ribbon: &[[f32; 4]],
        scene: &Scene,
    ) {
        let last = first + rows.len() / self.width;
        let steps = (ribbon.len() - 1) as f32;
        for (i, pair) in ribbon.windows(2).enumerate() {
            let (u0, u1) = (i as f32 / steps, (i + 1) as f32 / steps);
            if u0 > strand.lit {
                break;
            }
            let [a, b] = [pair[0], pair[1]];
            let corners = [
                [a[0], a[1], u0, -LICK],
                [a[2], a[3], u0, LICK],
                [b[0], b[1], u1, -LICK],
                [b[2], b[3], u1, LICK],
            ];
            for triangle in [[0, 1, 2], [1, 3, 2]] {
                let points = triangle.map(|c| corners[c]);
                fill(points, first, last, self.width, |x, y, u, v| {
                    let cell = &mut rows[(y - first) * self.width + x];
                    *cell += self.burn(strand, u, v, scene.time);
                });
            }
        }
    }

    /// How hot a strand is `u` along it and `v` across it.
    #[inline]
    fn burn(&self, strand: &Strand, u: f32, v: f32, time: f32) -> f32 {
        let across = v.abs();
        let seed = strand.seed;
        // Flames run out along the strand, and the barbs of a feather slant back from its quill.
        let lick = self.noise.at(u * 34.0 - time * 62.0 + seed, v * 9.0 + seed * 1.7);
        // Past the tip of the longest flame.
        if across - 1.0 > 0.38 * 1.25 {
            return 0.0;
        }
        let barb =
            self.noise.at(u * 150.0 - across * 26.0 - time * 48.0 + seed * 3.0, v * 7.0 + seed);
        let (body, spine) = match strand.shape {
            Shape::Feather => {
                let edge = 1.0 - across - (lick - 0.38) * 1.25 - u * u * 0.25;
                (smooth(edge * 1.7) * (0.25 + 1.15 * barb * barb + 0.3 * lick), 0.75)
            }
            Shape::Plume => {
                let eye = if u > 0.55 { (-((u - 0.86) * 11.0).powi(2)).exp() } else { 0.0 };
                let ring = if eye > 0.0 { (-((across - 0.52) * 6.0).powi(2)).exp() } else { 0.0 };
                let edge = 1.0 - across - (lick - 0.40) * (1.15 - 0.7 * eye);
                let vane = smooth(edge * 1.6) * (0.18 + 0.95 * barb * barb + 0.25 * lick);
                (vane * (1.0 - 0.75 * eye) + eye * ring * 1.5, 0.95 * (1.0 - 0.3 * eye))
            }
            Shape::Bone => (smooth((1.0 - across - (lick - 0.35) * 0.9) * 1.8) * (0.5 + barb), 0.8),
            Shape::Flesh => {
                let edge = 1.0 - across - (lick - 0.35) * 0.9;
                // Hotter at its edges than through the middle, as if lit from behind.
                (smooth(edge * 1.5) * (0.20 + 0.9 * across * across + 0.7 * barb * lick), 0.0)
            }
        };
        let quill = if spine > 0.0 && across < 0.5 {
            (-(v * 5.5) * (v * 5.5)).exp() * spine * (1.0 - u * 0.65) * (0.55 + 0.9 * lick)
        } else {
            0.0
        };
        if body + quill <= 0.001 {
            return 0.0;
        }
        // The end that has just caught burns brightest.
        let front = strand.lit - u;
        let caught = smooth(front * 9.0);
        let fresh = if strand.lit < 1.1 { (-front * front * 90.0).exp() * 1.1 } else { 0.0 };
        let tip = match strand.shape {
            Shape::Plume => 1.0 - smooth((u - 0.90) / 0.10) * 0.9,
            Shape::Flesh => 1.0,
            _ => 1.0 - smooth((u - 0.72) / 0.28) * 0.85,
        };
        let root = 0.55 + 0.45 * smooth(u * 7.0);
        (body + quill) * (strand.heat + fresh * body.min(1.0)) * caught * tip * root
    }

    fn fly(&mut self, scene: &Scene, window: (f32, f32), dt: f32) {
        // From the edge, from the wings, and most of all from the line it's burning away along.
        let live = scene.opacity * scene.edge_heat;
        let mut rate = 46.0 * live * scene.edge;
        let burning = scene.burned > 0.0 && scene.burned < 1.0;
        if burning {
            rate += 80.0;
        }
        let bird = scene.poses.last().filter(|bird| !bird.strands.is_empty());
        if bird.is_some() {
            rate += 60.0 * live;
        }
        self.owed = (self.owed + rate * dt).min(30.0);
        while self.owed >= 1.0 {
            self.owed -= 1.0;
            let r = &mut self.random;
            let pick = r.unit();
            let (at, speed) = if burning && pick < 0.65 {
                let y = window.1 * (1.0 - scene.burned * 1.3) + r.between(0.0, 60.0);
                ((r.unit() * window.0, y), (r.between(-50.0, 50.0), r.between(-420.0, -160.0)))
            } else if let Some(bird) = bird.filter(|_| pick < 0.6) {
                let strand = &bird.strands[(r.unit() * bird.strands.len() as f32) as usize];
                let (x, y) = strand.curve[2];
                let at = (bird.heart.0 + x * scene.size, bird.heart.1 + y * scene.size);
                (at, (r.between(-70.0, 70.0), r.between(-190.0, -20.0)))
            } else {
                let at = (r.unit() * window.0, window.1 + 4.0);
                (at, (r.between(-30.0, 30.0), r.between(-330.0, -120.0)))
            };
            let life = r.between(0.7, 2.3);
            let size = r.between(0.7, 1.9);
            self.sparks.push(Spark { at, speed, age: 0.0, life, size });
        }
        let (w, h, k) = (self.width, self.height, self.scale);
        let noise = &self.noise;
        let heat = &mut self.heat;
        self.sparks.retain_mut(|spark| {
            spark.age += dt;
            let sway = noise.at(spark.at.0 * 0.09, spark.at.1 * 0.09 + scene.time * 9.0) - 0.5;
            spark.speed.0 += sway * 900.0 * dt;
            spark.speed.1 -= 40.0 * dt;
            spark.at.0 += spark.speed.0 * dt;
            spark.at.1 += spark.speed.1 * dt;
            let left = 1.0 - spark.age / spark.life;
            if left <= 0.0 || spark.at.1 < -10.0 {
                return false;
            }
            let twinkle = 0.65 + 0.35 * (spark.age * 21.0 + spark.life * 40.0).sin();
            let glow = left.sqrt() * twinkle * scene.opacity * 1.7;
            let (cx, cy) = (spark.at.0 * k, spark.at.1 * k);
            let radius = (spark.size * k).max(0.75);
            let reach = (radius * 2.0).ceil() as i32;
            for y in cy as i32 - reach..=cy as i32 + reach {
                for x in cx as i32 - reach..=cx as i32 + reach {
                    if x < 0 || y < 0 || x >= w as i32 || y >= h as i32 {
                        continue;
                    }
                    let (dx, dy) = (x as f32 + 0.5 - cx, y as f32 + 0.5 - cy);
                    let fall = (-(dx * dx + dy * dy) / (radius * radius) * 1.2).exp();
                    let cell = &mut heat[y as usize * w + x as usize];
                    *cell = cell.max(fall * glow);
                }
            }
            true
        });
    }

    /// A soft copy of the fire, for the light it throws around it.
    fn spread_glow(&mut self) {
        let (w, h) = (self.width, self.height);
        let (cw, ch) = (w.div_ceil(COARSE), h.div_ceil(COARSE));
        for cy in 0..ch {
            for cx in 0..cw {
                let (mut sum, mut n) = (0.0, 0.0);
                for y in (cy * COARSE..((cy + 1) * COARSE).min(h)).step_by(2) {
                    for x in (cx * COARSE..((cx + 1) * COARSE).min(w)).step_by(2) {
                        sum += self.heat[y * w + x].min(HOTTEST);
                        n += 1.0;
                    }
                }
                self.glow[cy * cw + cx] = sum / n;
            }
        }
        // Three passes of a plain average come out as good as round.
        let radius = ((26.0 * self.scale) as usize / COARSE).max(1);
        for _ in 0..3 {
            average(&self.glow, &mut self.blur, cw, ch, radius);
            average(&self.blur, &mut self.glow, ch, cw, radius);
        }
    }

    fn colour(&self, rows: &mut [u8], first: usize, scene: &Scene, window: (f32, f32)) {
        let (w, k, time) = (self.width, self.scale, scene.time);
        // The line it burns along starts below the window and ends above it.
        let front = window.1 * (1.12 - scene.burned * 1.45);
        let (mut light, mut rim) = (vec![0.0; w], vec![0.0; w]);
        for (row, line) in rows.chunks_mut(w * 4).enumerate() {
            let ty = first + row;
            let y = (ty as f32 + 0.5) / k;
            let fire = &self.heat[ty * w..][..w];
            self.finer(&self.glow, ty, &mut light);
            self.finer(&self.rim, ty, &mut rim);
            // Noise only moves the line so far.
            let near_front = scene.burned > 0.0 && (y - front).abs() < 330.0;
            let gone = scene.burned > 0.0 && !near_front && y > front;
            let quiet_row = 2.1 - ((y - scene.words.1) / (scene.size * 0.19)).powi(2);
            let oy = y / window.1 - 0.5;
            for (tx, pixel) in line.as_chunks_mut::<4>().0.iter_mut().enumerate() {
                let x = (tx as f32 + 0.5) / k;
                let mut veil = scene.veil;
                let mut hidden = if gone { 0.0 } else { 1.0 };
                let mut heat = 0.0;
                if near_front {
                    let ragged = self.noise.at(x * 0.085, y * 0.085 - time * 5.0) - 0.5;
                    let fine = self.noise.at(x * 0.34 + 40.0, y * 0.34 - time * 16.0) - 0.5;
                    // Positive where it has already gone.
                    let past = y - front + ragged * 210.0 + fine * 46.0;
                    hidden = 1.0 - smooth(past / 5.0 + 0.5);
                    let near = if past > 0.0 { (-past / 7.0).exp() } else { (past / 34.0).exp() };
                    heat += near * (0.75 + 0.9 * fine + 0.5 * ragged) * 1.35;
                    // Charred just ahead of the flame.
                    veil = lerp(veil, 1.0, (past / 120.0).exp().min(1.0) * 0.8);
                }
                veil *= hidden;
                heat += rim[tx] * hidden;

                let (mut fire, mut light) = (fire[tx], light[tx]);
                if scene.hush > 0.0 && quiet_row > 0.0 {
                    let dx = (x - scene.words.0) / (scene.size * 0.62);
                    let quiet = 1.0 - scene.hush * 0.90 * smooth((quiet_row - dx * dx) * 0.6);
                    fire *= quiet;
                    light *= 0.4 + 0.6 * quiet;
                }
                heat += fire;
                if hidden < 1.0 {
                    // Over the app itself only what's bright shows: embers fade to red specks.
                    let bare = 1.0 - hidden;
                    heat = (heat - 0.42 * bare).max(0.0) * (1.0 + 0.5 * bare);
                    light *= 1.0 - 0.6 * bare;
                }
                let step = (heat * ((RAMP - 1) as f32 / HOTTEST)).min((RAMP - 1) as f32) as usize;
                let [r, g, b] = self.ramp[step];
                let glow = light * 1.15;
                let (r, g, b) = (r + glow * 0.95, g + glow * 0.20, b + glow * 0.035);
                // Light adds to what's behind it, so it covers only as much as it is bright.
                let cover = r.max(g).max(b).min(1.0);
                let alpha = 1.0 - (1.0 - veil) * (1.0 - cover);
                if alpha <= 0.002 {
                    continue;
                }
                // The dark behind it: nearly black, warmer towards the edge.
                let ox = x / window.0 - 0.5;
                let warm = ((ox * ox + oy * oy) * 2.6).min(1.0) * scene.edge_heat.min(1.0);
                let dark = [0.014, 0.012 + 0.008 * warm, 0.050 + 0.085 * warm];
                // A little noise, or the darkest shades show as steps.
                let grain = (((tx * 7 + ty * 13) ^ (tx * 3)) & 15) as f32 / 15.0;
                let behind = veil * (1.0 - cover);
                let bright = 255.0 / alpha;
                for ((out, lit), dark) in pixel.iter_mut().zip([b, g, r]).zip(dark) {
                    *out = ((lit + dark * behind) * bright + grain) as u8;
                }
                pixel[3] = (alpha * scene.opacity * 255.0 + 0.5) as u8;
            }
        }
    }
}

/// How far past its own edge a strand's flames can reach.
const LICK: f32 = 1.5;

fn girth(shape: Shape, u: f32) -> f32 {
    match shape {
        Shape::Feather => 0.35 + 0.65 * (u.powf(0.7) * std::f32::consts::PI * 0.80).sin().max(0.0),
        Shape::Bone => 1.0 - 0.45 * u,
        Shape::Plume => {
            let eye = (-((u - 0.86) * 8.0).powi(2)).exp();
            (0.42 + 0.20 * (u * 3.1).sin() + eye * 0.75) * (1.0 - smooth((u - 0.86) / 0.14)).sqrt()
        }
        Shape::Flesh => 0.30 + 0.70 * (u * std::f32::consts::PI).sin().max(0.0).sqrt(),
    }
}

#[inline]
fn smooth(t: f32) -> f32 {
    let t = t.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

#[inline]
fn sample(from: &[f32], w: usize, h: usize, x: f32, y: f32) -> f32 {
    let x = x.clamp(0.0, (w - 1) as f32);
    let y = y.clamp(0.0, (h - 1) as f32);
    let (x0, y0) = (x as usize, y as usize);
    let (x1, y1) = ((x0 + 1).min(w - 1), (y0 + 1).min(h - 1));
    let (tx, ty) = (x - x0 as f32, y - y0 as f32);
    lerp(
        lerp(from[y0 * w + x0], from[y0 * w + x1], tx),
        lerp(from[y1 * w + x0], from[y1 * w + x1], tx),
        ty,
    )
}

/// Averages along each row of `from`, and writes it turned on its side.
fn average(from: &[f32], to: &mut [f32], w: usize, h: usize, radius: usize) {
    let share = 1.0 / (radius * 2 + 1) as f32;
    for y in 0..h {
        let row = &from[y * w..(y + 1) * w];
        let mut sum: f32 = row[0] * radius as f32;
        sum += (0..=radius).map(|x| row[x.min(w - 1)]).sum::<f32>();
        for x in 0..w {
            to[x * h + y] = sum * share;
            sum += row[(x + radius + 1).min(w - 1)] - row[x.saturating_sub(radius)];
        }
    }
}

/// Visits the pixels of a triangle whose corners are `[x, y, u, v]`. Triangles that share a side
/// share no pixels.
fn fill(
    mut points: [[f32; 4]; 3],
    first: usize,
    last: usize,
    width: usize,
    mut visit: impl FnMut(usize, usize, f32, f32),
) {
    points.sort_by(|a, b| a[1].total_cmp(&b[1]));
    let [a, b, c] = points;
    let low = ((a[1] - 0.5).ceil().max(first as f32)) as usize;
    let high = (c[1] - 0.5).ceil().min(last as f32);
    if high <= low as f32 || c[1] - a[1] < 1e-6 {
        return;
    }
    let cross = |from: [f32; 4], to: [f32; 4], y: f32| {
        let t = (y - from[1]) / (to[1] - from[1]).max(1e-6);
        [0, 2, 3].map(|i| lerp(from[i], to[i], t))
    };
    for row in low..high as usize {
        let y = row as f32 + 0.5;
        let long = cross(a, c, y);
        let short = if y < b[1] { cross(a, b, y) } else { cross(b, c, y) };
        let (l, r) = if long[0] <= short[0] { (long, short) } else { (short, long) };
        let start = (l[0] - 0.5).ceil().max(0.0);
        let end = (r[0] - 0.5).ceil().min(width as f32);
        if end <= start {
            continue;
        }
        let span = (r[0] - l[0]).max(1e-6);
        let (du, dv) = ((r[1] - l[1]) / span, (r[2] - l[2]) / span);
        let skip = start + 0.5 - l[0];
        let (mut u, mut v) = (l[1] + du * skip, l[2] + dv * skip);
        for x in start as usize..end as usize {
            visit(x, row, u, v);
            u += du;
            v += dv;
        }
    }
}

const RAMP: usize = 1024;

/// The colours of fire, from nothing through deep red and orange to nearly white.
fn ramp() -> Vec<[f32; 3]> {
    const STOPS: [(f32, [f32; 3]); 8] = [
        (0.00, [0.0, 0.0, 0.0]),
        (0.14, [0.20, 0.014, 0.008]),
        (0.32, [0.56, 0.055, 0.016]),
        (0.55, [0.90, 0.20, 0.03]),
        (0.80, [1.00, 0.43, 0.07]),
        (1.10, [1.00, 0.68, 0.20]),
        (1.55, [1.00, 0.88, 0.52]),
        (2.20, [1.00, 0.98, 0.88]),
    ];
    (0..RAMP)
        .map(|i| {
            let heat = i as f32 / (RAMP - 1) as f32 * HOTTEST;
            let next =
                STOPS.iter().position(|(at, _)| *at >= heat).unwrap_or(STOPS.len() - 1).max(1);
            let ((from, a), (to, b)) = (STOPS[next - 1], STOPS[next]);
            let t = ((heat - from) / (to - from)).clamp(0.0, 1.0);
            [0, 1, 2].map(|c| lerp(a[c], b[c], t))
        })
        .collect()
}
