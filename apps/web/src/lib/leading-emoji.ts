/**
 * A page title that starts with an emoji and a word ("🚀 Launch plan") can hand that emoji to
 * the page icon. Pure, so it can be tested. Handles skin tones, ZWJ sequences, variation
 * selectors and flags; a lone emoji, or one with no space before the word, is not a match.
 */

const LEADING_EMOJI =
  /^((?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic}|\p{Emoji_Modifier})*))\s+(\S.*)$/u;

export function leadingEmoji(title: string): { emoji: string; rest: string } | null {
  const match = LEADING_EMOJI.exec(title);
  if (!match) return null;
  return { emoji: match[1]!, rest: match[2]! };
}
