/**
 * "Was this page ever used?" — the rule behind quietly discarding a page someone made with "+"
 * and then left without using (no more "Untitled" litter in the sidebar).
 *
 * Only an untouched page qualifies, and every condition below is checked on the server: the
 * client only says "I left this page", it never says the page is empty. The server reads these
 * facts from D1 (`discardFacts`), asks the page's Durable Object about the body (the live
 * document, so edits that have not reached D1 yet count), and then discards with one conditional
 * UPDATE that repeats the D1 conditions, so nothing can slip in between the check and the write.
 * Any doubt is a no.
 */

/**
 * How long after creation a page can still be discarded for being unused: a day. That is "this
 * sitting" with room for a tab left open overnight, without session bookkeeping. An empty page
 * that has sat in the sidebar for longer than that was kept on purpose (a placeholder someone
 * means to fill), and leaving it again says nothing new.
 */
export const DISCARD_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Everything the rule looks at. The `has*` flags come from one SQL read; see `discardFacts`. */
export type UntouchedFacts = {
  kind: string;
  parentType: string;
  databaseId: string | null;
  title: string;
  description: string;
  hasIcon: boolean;
  hasCover: boolean;
  locked: boolean;
  archived: boolean;
  isTemplate: boolean;
  createdBy: string | null;
  createdAt: string | null;
  /** The stored body (D1 snapshot) has no blocks with anything in them, and no plain text. */
  bodyBlank: boolean;
  /** Sub-pages, in any state (one in Trash still means the page was used). */
  hasChildren: boolean;
  hasComments: boolean;
  /** Someone other than the creator has opened it. */
  openedByOthers: boolean;
  favorited: boolean;
  /** Shared directly (not just inherited from where it sits), or has an invite link. */
  shared: boolean;
  published: boolean;
  hasAccessRequests: boolean;
  /** Any activity besides being created: renamed (even back to nothing), icon, cover, moved... */
  hasHistory: boolean;
  hasVersions: boolean;
  /** A file was attached to it at some point. */
  hasFiles: boolean;
  /** Another page links to or mentions it. */
  linkedFrom: boolean;
  /** Its own body holds references (blocks pointing at pages, databases, files). */
  hasBlockRefs: boolean;
  /** Relations, reminders, linked views, or notifications point at it. */
  referenced: boolean;
};

export type UntouchedReason =
  | "not-a-page"
  | "database-row"
  | "template"
  | "archived"
  | "not-creator"
  | "too-old"
  | "title"
  | "description"
  | "icon"
  | "cover"
  | "locked"
  | "body"
  | "children"
  | "comments"
  | "opened-by-others"
  | "favorited"
  | "shared"
  | "published"
  | "access-requests"
  | "history"
  | "versions"
  | "files"
  | "linked"
  | "referenced";

export type UntouchedVerdict = { ok: true } | { ok: false; reason: UntouchedReason };

/** Words only count when they are more than white space and invisible marks. */
const hasWords = (text: string | null | undefined) =>
  !!text && text.replace(/[\s\u200b-\u200f\u2060\ufeff\u00ad]/g, "") !== "";

/**
 * Whether `viewerId` may have this page discarded as unused, from the D1 facts. The body's
 * Durable Object is asked separately (it alone knows about edits still in flight).
 */
export function untouchedVerdict(
  facts: UntouchedFacts,
  viewerId: string,
  now: number,
): UntouchedVerdict {
  const no = (reason: UntouchedReason): UntouchedVerdict => ({ ok: false, reason });
  if (facts.kind !== "page") return no("not-a-page");
  if (facts.parentType === "database" || facts.databaseId) return no("database-row");
  if (facts.isTemplate) return no("template");
  if (facts.archived) return no("archived");
  if (!facts.createdBy || facts.createdBy !== viewerId) return no("not-creator");
  const created = facts.createdAt ? Date.parse(facts.createdAt) : Number.NaN;
  // A creation time in the future (clock skew) is as unknown as a missing one.
  if (!Number.isFinite(created) || now - created > DISCARD_WINDOW_MS || created - now > 60_000)
    return no("too-old");
  if (hasWords(facts.title)) return no("title");
  if (hasWords(facts.description)) return no("description");
  if (facts.hasIcon) return no("icon");
  if (facts.hasCover) return no("cover");
  if (facts.locked) return no("locked");
  if (!facts.bodyBlank) return no("body");
  if (facts.hasChildren) return no("children");
  if (facts.hasComments) return no("comments");
  if (facts.openedByOthers) return no("opened-by-others");
  if (facts.favorited) return no("favorited");
  if (facts.shared) return no("shared");
  if (facts.published) return no("published");
  if (facts.hasAccessRequests) return no("access-requests");
  if (facts.hasHistory) return no("history");
  if (facts.hasVersions) return no("versions");
  if (facts.hasFiles) return no("files");
  if (facts.linkedFrom) return no("linked");
  if (facts.hasBlockRefs) return no("body");
  if (facts.referenced) return no("referenced");
  return { ok: true };
}

/**
 * The cheap first look the page route takes, from the page row alone, to tell the client whether
 * leaving might discard the page. Only decides whether the client asks; the server rechecks all.
 */
export function mightBeUntouched(
  page: Pick<
    UntouchedFacts,
    | "kind"
    | "parentType"
    | "databaseId"
    | "title"
    | "description"
    | "hasIcon"
    | "hasCover"
    | "locked"
    | "archived"
    | "isTemplate"
    | "createdBy"
    | "createdAt"
  >,
  viewerId: string | null,
  now: number,
): boolean {
  if (!viewerId) return false;
  const verdict = untouchedVerdict(
    {
      ...page,
      bodyBlank: true,
      hasChildren: false,
      hasComments: false,
      openedByOthers: false,
      favorited: false,
      shared: false,
      published: false,
      hasAccessRequests: false,
      hasHistory: false,
      hasVersions: false,
      hasFiles: false,
      linkedFrom: false,
      hasBlockRefs: false,
      referenced: false,
    },
    viewerId,
    now,
  );
  return verdict.ok;
}
