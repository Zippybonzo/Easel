/**
 * When a page's floating contents (the table of contents rail) shows by itself.
 *
 * A page earns it when there is something to navigate: enough headings to make a list worth
 * reading, and enough length that scrolling to them is a chore. Four headings on a page more
 * than two screens tall does it; a short page never gets one, however many headings it has.
 * Once showing, it stays until the page clearly no longer wants it (three headings, or under
 * about one and a half screens), so it does not blink in and out while someone edits near the
 * line. The person can always turn it off for the page (`tocAutoOff`), or on for good (the
 * Contents module in Customize).
 */

export const AUTO_CONTENTS = {
  /** Headings it takes to appear, and to stay once shown. */
  minHeadings: 4,
  keepHeadings: 3,
  /** Page height, in viewport heights, it takes to appear, and to stay once shown. */
  minScreens: 2,
  keepScreens: 1.6,
} as const;

export function wantsContents(input: {
  headings: number;
  /** Height of the page's content column, in pixels. */
  height: number;
  /** Height of the viewport, in pixels. */
  viewport: number;
  /** Whether it is showing now (for the hysteresis). */
  showing: boolean;
}): boolean {
  const { headings, height, viewport, showing } = input;
  if (!(viewport > 0) || !(height > 0)) return false;
  const screens = height / viewport;
  return showing
    ? headings >= AUTO_CONTENTS.keepHeadings && screens >= AUTO_CONTENTS.keepScreens
    : headings >= AUTO_CONTENTS.minHeadings && screens >= AUTO_CONTENTS.minScreens;
}
