import type { Glyph } from "./glyph";

// Original glyphs for shapes Phosphor lacks, drawn on a 16px grid with straight edges on
// whole or half pixels so they stay crisp at the 16px design size.

const grid = 16;

const dot = (cx: number, cy: number, r: number) =>
  `M${cx} ${cy - r}a${r} ${r} 0 1 1 0 ${2 * r}a${r} ${r} 0 1 1 0-${2 * r}Z`;

/** Calendar with a solid header band and two binding tabs. */
export const calendar: Glyph = {
  grid,
  d: [
    "M4 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM4.25 6a.75.75 0 0 0-.75.75v5a.75.75 0 0 0 .75.75h7.5a.75.75 0 0 0 .75-.75v-5a.75.75 0 0 0-.75-.75Z",
    "M5.25 1a.75.75 0 0 1 .75.75V3.5H4.5V1.75A.75.75 0 0 1 5.25 1Z",
    "M10.75 1a.75.75 0 0 1 .75.75V3.5H10V1.75a.75.75 0 0 1 .75-.75Z",
  ],
};

/** Staggered bars of a timeline. */
export const timeline: Glyph = {
  grid,
  d: [
    "M3 3h5.5a1 1 0 0 1 0 2H3a1 1 0 0 1 0-2Z",
    "M6 7h6a1 1 0 0 1 0 2H6a1 1 0 0 1 0-2Z",
    "M9 11h4a1 1 0 0 1 0 2H9a1 1 0 0 1 0-2Z",
  ],
};

/** Two collapsed toggle rows. */
export const toggleList: Glyph = {
  grid,
  d: [
    "M3 3.25v4l3-2Z",
    "M3 9.25v4l3-2Z",
    "M8.25 4.5h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5Z",
    "M8.25 10.5h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5Z",
  ],
};

/** Three round dots, a little fuller than Phosphor's so "more" menus are easy to spot. */
export const dotsThree: Glyph = { grid, d: [dot(3, 8, 1.25), dot(8, 8, 1.25), dot(13, 8, 1.25)] };

/** Lines with a return arrow. */
export const wrapText: Glyph = {
  grid,
  outline: true,
  line: 1.25,
  d: "M2.75 4h10.5M2.75 8h8.75a2 2 0 0 1 0 4H8M9.5 10.5 8 12l1.5 1.5M2.75 12h2.5",
};

/** Star drawn as a stroked outline so a `fill` colour can fill it, as the favourite toggle does. */
export const star: Glyph = {
  grid,
  outline: true,
  line: 1.25,
  d: "M8 1.85 9.79 5.98 14.28 6.41 10.9 9.39 11.88 13.79 8 11.5 4.12 13.79 5.1 9.39 1.72 6.41 6.21 5.98Z",
};

export const starOff: Glyph = { ...star, slash: true };

/** A sticker: a rounded square with a peeled corner and a smile. */
export const sticker: Glyph = {
  grid,
  d: [
    `M4 2h8a2 2 0 0 1 2 2v5.5L9.5 14H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z${dot(5.75, 6, 0.9)}${dot(10.25, 6, 0.9)}M5.2 8.6a.75.75 0 0 1 1.05.15C6.6 9.2 7.2 9.5 8 9.5s1.4-.3 1.75-.75a.75.75 0 1 1 1.2.9C10.4 10.4 9.3 11 8 11s-2.4-.6-2.95-1.35a.75.75 0 0 1 .15-1.05Z`,
  ],
};

/** A chess knight, in place of the ♞ character, which every platform draws differently. */
export const knight: Glyph = {
  grid,
  d: "M4.5 14.25a.75.75 0 0 1-.75-.75v-.5c0-.41.34-.75.75-.75h.1c.2-1.9 1-3.1 2.15-4L4.7 8.3l-.9.9a.75.75 0 0 1-1.05 0l-.5-.5a.75.75 0 0 1-.1-.95L3.5 4.6l1.7-.7.8-2 1.4 1.2c3.9.1 6.35 2.6 6.35 6.4v3h.1c.41 0 .75.34.75.75v.5a.75.75 0 0 1-.75.75Z",
};
