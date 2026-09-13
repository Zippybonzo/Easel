export const notionColors = [
  "default",
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
] as const;
export type NotionColor = (typeof notionColors)[number];

export const chipVar = (c: string) =>
  `var(--chip-${notionColors.includes(c as NotionColor) ? c : "default"})`;
export const chipTextVar = (c: string) =>
  `var(--chip-text-${notionColors.includes(c as NotionColor) ? c : "default"})`;
export const textColorVar = (c: string) => `var(--color-text-${c})`;
export const bgColorVar = (c: string) => `var(--color-bg-${c})`;

/**
 * Icon colour for a tinted surface. Unlike textColorVar this is tuned for
 * contrast against the matching --color-bg-* rather than the page background.
 */
export const calloutIconVar = (c: string) =>
  `var(--callout-icon-${notionColors.includes(c as NotionColor) ? c : "default"})`;

const userPalette = [
  "#eb5757",
  "#dd6b20",
  "#d9a406",
  "#0f9d58",
  "#0b8043",
  "#2383e2",
  "#6940a5",
  "#ad1a72",
  "#c14c8a",
  "#337ea9",
];
export const colorForUser = (id: string): string => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return userPalette[h % userPalette.length]!;
};

export const chartPalette = [
  "#2383e2",
  "#0f9d58",
  "#d9730d",
  "#9065b0",
  "#c14c8a",
  "#d44c47",
  "#cb912f",
  "#337ea9",
  "#448361",
  "#9f6b53",
];

export const colorSchemes: Record<string, string[]> = {
  default: chartPalette,
  blue: ["#0b4f79", "#15699f", "#2383e2", "#5ea9ea", "#9acbf2", "#cbe4f9"],
  green: ["#12503a", "#1a6f51", "#0f9d58", "#4fbe86", "#8fd6b2", "#cbebda"],
  warm: ["#8a2d20", "#c1502e", "#d9730d", "#e59b45", "#f0c383", "#f7e2c4"],
  mono: ["#37352f", "#5a5852", "#787774", "#9b9a97", "#c6c5c2", "#e3e2e0"],
};
