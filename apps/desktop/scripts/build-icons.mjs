// Draws Easel Desktop's icons from the logo (apps/web/src/lib/brand.ts) with Playwright's
// Chromium (a global or workspace `playwright`), so there's no image tooling to install. Run with
// `pnpm icons` after changing the logo; the PNGs are committed.
//
// It also writes build/Easel.icon, the Icon Composer bundle macOS 26 draws as Liquid Glass: the
// easel in three layers (legs at the back, the canvas as glass, the face on top) over a paper
// tile. electron-builder compiles it with Xcode 26's actool into Assets.car, plus an .icns for
// older macOS. Open it in Icon Composer to fine-tune; it round-trips.
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

const LEGS = "M16.35 35.2l-2.85 7.3M31.65 35.2l2.85 7.3M24 35.2v5.3";
const CANVAS =
  "M12.2 11.8c7.3-1.5 14.7-1.8 22.1-.9 1.3.2 2.3 1.2 2.5 2.5.8 5.8.7 11.6-.3 17.4-.2 1.3-1.3 2.3-2.6 2.5-6.9 1-13.9 1-20.8 0-1.3-.2-2.3-1.2-2.5-2.5-.9-5.5-.9-11 0-16.5.2-1.3 1.1-2.2 1.6-2.5Z";
const SMILE = "M20.2 26.5c2.3 2.1 5.3 2.1 7.6 0";
const easel = (ink, paper, width) =>
  `<g stroke="${ink}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="${LEGS}"/><path d="${CANVAS}" fill="${paper}"/><path d="${SMILE}"/></g><ellipse cx="19.3" cy="20.7" rx="1.9" ry="2.3" fill="${ink}"/><ellipse cx="28.7" cy="20.7" rx="1.9" ry="2.3" fill="${ink}"/>`;

// The app icon: the easel on a soft white tile with a warm gradient, inset as macOS expects.
const appIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="1024" height="1024">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#f1efe9"/>
    </linearGradient>
    <filter id="s" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="0.6" stdDeviation="0.8" flood-color="#000" flood-opacity="0.22"/>
    </filter>
  </defs>
  <rect x="4" y="4" width="40" height="40" rx="9.2" fill="url(#g)" filter="url(#s)"/>
  <g transform="translate(7.4 6.2) scale(0.69)">${easel("#37352f", "#fff", 3)}</g>
</svg>`;

const tray = (ink) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="5 6 38 38" width="32" height="32">${easel(ink, "none", 4)}</svg>`;
const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="32" height="32"><circle cx="8" cy="8" r="7" fill="#eb5757"/></svg>`;

// ----- Liquid Glass (Icon Composer) ---------------------------------------------------------

// The mark on Icon Composer's full 1024pt canvas (the system masks and lights the tile): about
// two-thirds of the tile's height, centred on the whole easel (canvas and legs, y 10.3–42.5),
// not just the canvas.
const ON_CANVAS = "translate(1.2 -0.58) scale(0.95)";
const layer = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="1024" height="1024"><g transform="${ON_CANVAS}" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>\n`;
const INK = "#37352f";
const glassLayers = {
  "legs.svg": layer(`<path d="${LEGS}" stroke="${INK}" stroke-width="3" fill="none"/>`),
  "canvas.svg": layer(`<path d="${CANVAS}" stroke="${INK}" stroke-width="3" fill="#ffffff"/>`),
  "face.svg": layer(
    `<path d="${SMILE}" stroke="${INK}" stroke-width="3" fill="none"/><ellipse cx="19.3" cy="20.7" rx="1.9" ry="2.3" fill="${INK}"/><ellipse cx="28.7" cy="20.7" rx="1.9" ry="2.3" fill="${INK}"/>`,
  ),
};
const srgb = (hex, alpha = 1) => {
  const [r, g, b] = [1, 3, 5].map((i) =>
    (Number.parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(5),
  );
  return `srgb:${r},${g},${b},${alpha.toFixed(5)}`;
};
const iconJson = {
  "fill-specializations": [
    { value: { "linear-gradient": [srgb("#ffffff"), srgb("#ece9e2")] } },
    { appearance: "dark", value: { "linear-gradient": [srgb("#3a3936"), srgb("#1c1c1b")] } },
  ],
  // Ink stays solid ink: glass and translucency on the strokes washed them out to grey. The
  // canvas is the glass: opaque paper with the system's rim light and specular highlight.
  groups: [
    {
      name: "Face",
      layers: [{ name: "face", "image-name": "face.svg", glass: false }],
      shadow: { kind: "none", opacity: 0 },
      translucency: { enabled: false, value: 0 },
    },
    {
      name: "Canvas",
      layers: [{ name: "canvas", "image-name": "canvas.svg", glass: true }],
      lighting: "combined",
      specular: true,
      shadow: { kind: "neutral", opacity: 0.25 },
      translucency: { enabled: false, value: 0 },
    },
    {
      name: "Legs",
      layers: [
        {
          name: "legs",
          "image-name": "legs.svg",
          glass: false,
          "fill-specializations": [{ appearance: "dark", value: { solid: srgb("#f2f1ee") } }],
        },
      ],
      shadow: { kind: "neutral", opacity: 0.2 },
      translucency: { enabled: false, value: 0 },
    },
  ],
  "supported-platforms": { squares: ["macOS"] },
};
const bundle = join(root, "build/Easel.icon");
mkdirSync(join(bundle, "Assets"), { recursive: true });
writeFileSync(join(bundle, "icon.json"), `${JSON.stringify(iconJson, null, 2)}\n`);
for (const [name, svg] of Object.entries(glassLayers))
  writeFileSync(join(bundle, "Assets", name), svg);
console.log("wrote build/Easel.icon");

const outputs = [
  { file: "build/icon.png", svg: appIcon, size: 1024 },
  { file: "resources/icon.png", svg: appIcon, size: 512 },
  { file: "resources/tray.png", svg: tray("#37352f"), size: 32 },
  { file: "resources/badge.png", svg: badge, size: 32 },
];

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const { file, svg, size } of outputs) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<html><body style="margin:0;background:transparent">${svg.replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`)}</body></html>`,
  );
  const png = await page.locator("svg").screenshot({ omitBackground: true });
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), png);
  console.log(`wrote ${file}`);
}
await browser.close();
