import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");
const globals = read("app/globals.css");
const tokens = read("src/ui/tokens.css");
const notion = read("src/editor/theme/notion.css");

const toMs = (value: string, unit: string) => (unit === "s" ? Number(value) * 1000 : Number(value));

function durations(css: string) {
  return [...css.matchAll(/(?<![\w.-])(\d*\.?\d+)(ms|s)\b/g)].map((m) => ({
    ms: toMs(m[1]!, m[2]!),
    text: m[0],
  }));
}

describe("motion tokens", () => {
  const dur = Object.fromEntries(
    [...tokens.matchAll(/--dur-([a-z-]+):\s*(\d+)ms/g)].map((m) => [m[1]!, Number(m[2])]),
  );

  // Responses to input stay under 250ms. Arrivals (a first Home of the session, sign-in, a
  // conjured icon) are the one deliberate exception: infrequent, never in the way of input.
  const INFREQUENT = new Set(["arrive"]);

  it("keeps every shared duration at or under 250ms", () => {
    expect(Object.keys(dur).length).toBeGreaterThan(8);
    for (const [name, ms] of Object.entries(dur))
      if (!INFREQUENT.has(name)) expect(ms, name).toBeLessThanOrEqual(250);
  });

  it("keeps arrivals short enough to finish before anyone reaches for the page", () => {
    expect(dur.arrive).toBeLessThanOrEqual(300);
    expect(tokens).toMatch(/--arrive-step:\s*100ms/);
  });

  it("stages arrivals only for people who haven't asked for less motion", () => {
    const gated = globals.slice(globals.indexOf("@media (prefers-reduced-motion: no-preference)"));
    expect(gated).toMatch(/\.easel-arrive > \*\s*{\s*animation-name:\s*easel-arrive;/);
    expect(gated).toMatch(/\.easel-conjure\s*{\s*animation-name:\s*easel-conjure;/);
  });

  it("makes exits at least as quick as their entrances", () => {
    expect(dur["pop-out"]).toBeLessThanOrEqual(dur["pop-in"]!);
    expect(dur["modal-out"]).toBeLessThanOrEqual(dur.modal!);
  });

  it("keeps hover quicker than any reveal", () => {
    expect(dur.hover).toBeLessThanOrEqual(dur["pop-in"]!);
  });
});

describe("motion rules", () => {
  it("never declares a literal duration over 250ms outside shimmer and spinner loops", () => {
    const motion = globals.slice(
      globals.indexOf("* Motion"),
      globals.indexOf(".easel-comment-flash"),
    );
    const lines = motion.split("\n").filter((l) => !/easel-shimmer|easel-spin/.test(l));
    for (const { ms, text } of durations(lines.join("\n")))
      expect(ms, text).toBeLessThanOrEqual(250);
  });

  it("stops motion under prefers-reduced-motion but lets surfaces fade", () => {
    const start = globals.indexOf("* Reduced motion (macOS Reduce motion");
    expect(start).toBeGreaterThan(-1);
    const block = globals.slice(start);
    // Transitions keep opacity and colour only; everything else changes at once.
    expect(block).toMatch(/transition-property:\s*opacity,/);
    expect(block).not.toMatch(/transition-property:[^;]*(transform|height|width|grid-template)/);
    // Animations stop, except the listed surfaces, whose keyframes become opacity-only.
    expect(block).toMatch(/animation-duration:\s*0\.01ms\s*!important/);
    expect(block).toMatch(/:not\(\s*\.easel-popper,/);
    expect(block).not.toMatch(/translate|scale\(|rotate\(|blur\(/);
    for (const name of ["easel-pop-in", "easel-modal-out", "easel-peek-in", "easel-toast-in"])
      expect(block, name).toMatch(new RegExp(`@keyframes ${name} {\\s*from {\\s*opacity: [01];`));
    // After every keyframe it redefines, so its versions are the ones that apply.
    for (const name of ["easel-pop-in", "easel-drawer-out"])
      expect(globals.lastIndexOf(`@keyframes ${name} `), name).toBeGreaterThan(start);
  });

  it("hands tooltips over without a flicker inside the skip-delay window", () => {
    expect(globals).toMatch(/\.easel-tooltip\[data-state="instant-open"\]\s*{\s*animation:\s*none/);
    expect(globals).toMatch(
      /\.easel-tooltip\[data-state="instant-open"\]\)\s*\.easel-tooltip\[data-state="closed"\]/,
    );
  });

  it("animates every floating surface out as well as in", () => {
    for (const cls of [
      "easel-popper",
      "easel-overlay",
      "easel-modal",
      "easel-peek",
      "easel-panel-slot",
    ])
      expect(globals, cls).toContain(`.${cls}[data-state="closed"]`);
  });

  it("only animates toggle children while a toggle is being used", () => {
    expect(notion).toContain(":root[data-toggling]");
    expect(notion).toContain("allow-discrete");
    expect(notion).toContain("@starting-style");
  });
});
