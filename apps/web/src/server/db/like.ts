/**
 * Searching with LIKE: the user's text, with `%`, `_` and `\` taken literally. Pair it with
 * `ESCAPE '\'` in the SQL, or the backslashes are ordinary characters.
 */
export const escapeLike = (text: string): string => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/** `%text%`, for "contains". */
export const likeContains = (text: string): string => `%${escapeLike(text)}%`;

/** The clause that goes after each LIKE. */
export const LIKE_ESCAPE = "ESCAPE '\\'";
