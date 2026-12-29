//! Smooth noise that repeats, worked out once and looked up after that.

const SIZE: usize = 256;
const MASK: i32 = SIZE as i32 - 1;

pub struct Noise {
    values: Vec<f32>,
}

impl Noise {
    pub fn new(seed: u32) -> Self {
        let mut random = Random::new(seed);
        let mut values = vec![0.0f32; SIZE * SIZE];
        let mut weight = 1.0;
        // From broad to fine. Each octave's grid divides the tile, so the edges meet.
        for cells in [8usize, 16, 32, 64] {
            let grid: Vec<f32> = (0..cells * cells).map(|_| random.unit()).collect();
            let step = SIZE / cells;
            for y in 0..SIZE {
                for x in 0..SIZE {
                    let (cx, cy) = (x / step, y / step);
                    let ease = |v: usize| {
                        let t = (v % step) as f32 / step as f32;
                        t * t * (3.0 - 2.0 * t)
                    };
                    let (tx, ty) = (ease(x), ease(y));
                    let at = |x: usize, y: usize| grid[(y % cells) * cells + x % cells];
                    let top = lerp(at(cx, cy), at(cx + 1, cy), tx);
                    let bottom = lerp(at(cx, cy + 1), at(cx + 1, cy + 1), tx);
                    values[y * SIZE + x] += lerp(top, bottom, ty) * weight;
                }
            }
            weight *= 0.55;
        }
        // Stretched to fill 0 to 1, so thresholds mean the same whatever the seed.
        let (low, high) =
            values.iter().fold((f32::MAX, f32::MIN), |(l, h), v| (l.min(*v), h.max(*v)));
        for value in &mut values {
            *value = (*value - low) / (high - low);
        }
        Self { values }
    }

    /// The value at a point, from 0 to 1. The broadest shapes in it are 32 across.
    #[inline]
    pub fn at(&self, x: f32, y: f32) -> f32 {
        let ((x0, tx), (y0, ty)) = (whole(x), whole(y));
        let (x0, y0) = (x0 & MASK, y0 & MASK);
        let (x1, y1) = ((x0 + 1) & MASK, (y0 + 1) & MASK);
        let v = |x: i32, y: i32| self.values[((y as usize) << 8 | x as usize) & 0xffff];
        lerp(lerp(v(x0, y0), v(x1, y0), tx), lerp(v(x0, y1), v(x1, y1), tx), ty)
    }
}

/// Rounded down, and what was left over. `f32::floor` is a call into the C library on the oldest
/// processors we build for, which is all of them as far as the compiler knows.
#[inline]
fn whole(v: f32) -> (i32, f32) {
    let down = v as i32 - i32::from(v < 0.0);
    (down, v - down as f32)
}

#[inline]
pub fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

/// Small and repeatable: the same welcome every time.
pub struct Random(u32);

impl Random {
    pub fn new(seed: u32) -> Self {
        Self(seed | 1)
    }

    pub fn unit(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        (self.0 >> 8) as f32 / (1 << 24) as f32
    }

    pub fn between(&mut self, low: f32, high: f32) -> f32 {
        lerp(low, high, self.unit())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeats_without_a_seam() {
        let noise = Noise::new(7);
        for i in 0..40 {
            let (x, y) = (i as f32 * 6.3, i as f32 * 11.7);
            assert!((noise.at(x, y) - noise.at(x + 256.0, y - 512.0)).abs() < 1e-3);
            assert!((0.0..=1.0).contains(&noise.at(x, y)));
        }
        assert!((noise.at(255.99, 9.0) - noise.at(256.01, 9.0)).abs() < 0.02);
    }
}
