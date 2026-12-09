/**
 * The answer someone gave last time a dialog asked, so it can be the preselected answer next
 * time. Kept in this browser (presentation only), per person, and always read through an
 * allow-list so a stale or hand-edited value is ignored. Anything that changes access still
 * needs its own click: only the preselection is remembered.
 */

const key = (name: string, userId: string) => `easel:last:${name}:${userId}`;

export function readLastChoice<T extends string>(
  name: string,
  userId: string,
  allowed: readonly T[],
): T | null {
  try {
    const value = localStorage.getItem(key(name, userId));
    return value && (allowed as readonly string[]).includes(value) ? (value as T) : null;
  } catch {
    return null;
  }
}

/** The raw stored value, for a caller that checks it against a list only it can know. */
export function readLastText(name: string, userId: string): string | null {
  try {
    return localStorage.getItem(key(name, userId));
  } catch {
    return null;
  }
}

export function writeLastChoice(name: string, userId: string, value: string): void {
  try {
    localStorage.setItem(key(name, userId), value);
  } catch {}
}

export const SHARE_ROLES = ["view", "comment", "edit", "full"] as const;
export type ShareRole = (typeof SHARE_ROLES)[number];

/**
 * The role a one-click share gives: the one this person last gave someone, but never Full
 * access (letting someone re-share is always chosen on purpose), and Can edit when there is
 * no history (what Easel always gave).
 */
export function shareRoleFrom(last: ShareRole | null, cap: ShareRole = "edit"): ShareRole {
  const order = SHARE_ROLES.indexOf.bind(SHARE_ROLES);
  const wanted = last ?? "edit";
  return order(wanted) > order(cap) ? cap : wanted;
}
