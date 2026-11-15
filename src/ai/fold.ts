/**
 * A name as it is compared when the model (or a person) types one: no diacritics, no case, one
 * space between words. "  Café   Menu " and "cafe menu" are the same option.
 */
export const foldName = (text: string): string =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
