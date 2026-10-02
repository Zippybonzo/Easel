const MIN_HEIGHT = 240;
const MAX_HEIGHT = 1600;

export const clampPdfHeight = (value: number) =>
  Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, value)));
