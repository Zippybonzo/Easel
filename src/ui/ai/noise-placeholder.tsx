"use client";

import { cn } from "@/lib/cn";
import { type ReactNode, useLayoutEffect, useRef } from "react";

/**
 * Where a picture is about to appear: a slow, warm Perlin field that drifts while the model
 * draws. Each one is its own: the seed is the prompt and the moment it was asked, and the hue
 * comes from the prompt, somewhere between amber, coral and rose, so the same words lean the
 * same way and a fresh try still looks fresh. Pale in light mode, embers in dark. The field is
 * drawn small and scaled up (it is soft anyway), pauses when off screen, and holds still for
 * anyone who prefers less motion.
 */

const GRID_W = 48;

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Classic 3D gradient noise over a seeded permutation, in roughly [-1, 1]. */
function perlin(seed: number) {
  const random = mulberry32(seed);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [p[i], p[j]] = [p[j]!, p[i]!];
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255]!;
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a: number, b: number, t: number) => a + t * (b - a);
  const grad = (h: number, x: number, y: number, z: number) => {
    const g = h & 15;
    const u = g < 8 ? x : y;
    const v = g < 4 ? y : g === 12 || g === 14 ? x : z;
    return ((g & 1) === 0 ? u : -u) + ((g & 2) === 0 ? v : -v);
  };
  return (x: number, y: number, z: number) => {
    const X = Math.floor(x) & 255;
    const Y = Math.floor(y) & 255;
    const Z = Math.floor(z) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const zf = z - Math.floor(z);
    const u = fade(xf);
    const v = fade(yf);
    const w = fade(zf);
    const A = perm[X]! + Y;
    const AA = perm[A]! + Z;
    const AB = perm[A + 1]! + Z;
    const B = perm[X + 1]! + Y;
    const BA = perm[B]! + Z;
    const BB = perm[B + 1]! + Z;
    return lerp(
      lerp(
        lerp(grad(perm[AA]!, xf, yf, zf), grad(perm[BA]!, xf - 1, yf, zf), u),
        lerp(grad(perm[AB]!, xf, yf - 1, zf), grad(perm[BB]!, xf - 1, yf - 1, zf), u),
        v,
      ),
      lerp(
        lerp(grad(perm[AA + 1]!, xf, yf, zf - 1), grad(perm[BA + 1]!, xf - 1, yf, zf - 1), u),
        lerp(
          grad(perm[AB + 1]!, xf, yf - 1, zf - 1),
          grad(perm[BB + 1]!, xf - 1, yf - 1, zf - 1),
          u,
        ),
        v,
      ),
      w,
    );
  };
}

type Rgb = [number, number, number];

function hsl(h: number, s: number, l: number): Rgb {
  const hue = (((h % 360) + 360) % 360) / 360;
  const k = (n: number) => (n + hue * 12) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

/**
 * Four warm stops from one hue: from amber at the light end down through coral to rose at the
 * other, never towards yellow-green. Pale in light mode, embers in dark.
 */
function palette(hue: number, dark: boolean): Rgb[] {
  return dark
    ? [
        hsl(hue - 30, 0.45, 0.08),
        hsl(hue - 18, 0.6, 0.17),
        hsl(hue - 6, 0.75, 0.3),
        hsl(hue + 6, 0.9, 0.48),
      ]
    : [
        hsl(hue + 6, 0.9, 0.95),
        hsl(hue - 6, 0.88, 0.87),
        hsl(hue - 18, 0.85, 0.79),
        hsl(hue - 32, 0.8, 0.72),
      ];
}

function shade(stops: Rgb[], t: number): Rgb {
  const x = Math.max(0, Math.min(0.9999, t)) * (stops.length - 1);
  const i = Math.floor(x);
  const f = x - i;
  const a = stops[i]!;
  const b = stops[i + 1]!;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

const isDark = () => {
  const root = document.documentElement;
  const set = root.dataset.theme;
  if (set === "dark" || set === "amoled") return true;
  if (set === "light") return false;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
};

export function NoisePlaceholder({
  seed,
  ratio,
  className,
  children,
  fill,
}: {
  /** What makes this one its own: the prompt, plus anything that changes per attempt. */
  seed: string;
  /** Width over height. */
  ratio: number;
  /** Cover the parent (over a picture being made again) instead of taking its own shape. */
  fill?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);

  // Set up before the first paint, so the field is there from its first frame (not its backing
  // colour for one frame, which flashes when it lands over a picture).
  useLayoutEffect(() => {
    const el = canvas.current;
    const context = el?.getContext("2d");
    if (!el || !context) return;
    const w = GRID_W;
    const h = Math.max(8, Math.round(GRID_W / Math.max(0.25, Math.min(4, ratio))));
    el.width = w;
    el.height = h;
    const image = context.createImageData(w, h);
    const noise = perlin(hash(seed));
    // Somewhere warm, chosen by the words: from coral (14°) to amber (38°) at its centre.
    const hue = 14 + (hash(`hue:${seed.replace(/@\d+$/, "")}`) % 25);
    let stops = palette(hue, isDark());
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let visible = true;
    let frame = 0;
    const started = performance.now();

    const draw = (now: number) => {
      const t = (now - started) / 9000;
      const data = image.data;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const nx = x / w;
          const ny = y / w;
          // Two octaves, with the first warping the second, for slow folds rather than blobs.
          const warp = noise(nx * 1.6, ny * 1.6, t * 0.6);
          const n =
            noise(nx * 2.4 + warp * 0.9, ny * 2.4 - warp * 0.6, t) * 0.75 +
            noise(nx * 6, ny * 6, t * 1.7) * 0.25;
          const [r, g, b] = shade(stops, 0.5 + n * 0.85);
          const i = (y * w + x) * 4;
          data[i] = r;
          data[i + 1] = g;
          data[i + 2] = b;
          data[i + 3] = 255;
        }
      }
      context.putImageData(image, 0, 0);
    };

    // The field drifts slowly enough that thirty frames a second look the same as sixty, for
    // half the work; off screen it isn't drawn at all.
    let drawn = 0;
    const loop = (now: number) => {
      if (visible && now - drawn >= 32) {
        drawn = now;
        draw(now);
      }
      frame = requestAnimationFrame(loop);
    };
    if (still) draw(started + 4000);
    else {
      draw(started);
      drawn = started;
      frame = requestAnimationFrame(loop);
    }

    const seen = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
    });
    seen.observe(el);
    // The theme can change while it draws.
    const retheme = () => {
      stops = palette(hue, isDark());
      if (still) draw(started + 4000);
    };
    const themeObserver = new MutationObserver(retheme);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class"],
    });
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    media?.addEventListener?.("change", retheme);

    return () => {
      cancelAnimationFrame(frame);
      seen.disconnect();
      themeObserver.disconnect();
      media?.removeEventListener?.("change", retheme);
    };
  }, [seed, ratio]);

  return (
    <div
      className={cn("ai-noise", fill && "ai-noise--fill", className)}
      style={fill ? undefined : { aspectRatio: String(ratio) }}
    >
      <canvas ref={canvas} className="ai-noise-canvas" aria-hidden />
      <div className="ai-noise-content">{children}</div>
    </div>
  );
}
