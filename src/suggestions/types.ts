/**
 * Suggested edits, shared by the server and the client (docs/suggestions.md). One suggestion is
 * one thing someone proposes: a block rewritten, added or removed on a page, a value changed on
 * a database row or base record, or a row or record added or removed.
 */
export type SuggestionTarget = "block" | "row" | "record";
export type SuggestionOp = "replace" | "insert" | "delete" | "update" | "create";
export type BlockPlacement = "after" | "before" | "child";

export type SuggestionAuthor = { id: string; name: string; avatarUrl: string | null };

export type SuggestionDTO = {
  id: string;
  pageId: string;
  target: SuggestionTarget;
  op: SuggestionOp;
  /** Block id (replace/delete), row page id, or record id as a string. */
  targetId: string | null;
  tableId: string | null;
  /** Property (rows) or field (records) of an `update`. */
  fieldId: string | null;
  /** Inserted blocks go `placement` this block. */
  anchorId: string | null;
  placement: BlockPlacement | null;
  /** Blocks: the block as it was. Cells: the value as it was. */
  before: unknown;
  /** Blocks: the block(s) proposed. Cells: the value proposed. Creates: the values. */
  after: unknown;
  author: SuggestionAuthor;
  createdAt: string;
  updatedAt: string;
};

/** What the person may do with suggestions where they are. */
export type SuggestionRights = { suggest: boolean; resolve: boolean };

/** One block-level change from someone's suggesting session, as the editor computes it. */
export type BlockDraft = {
  /** Stable per change: the changed block's id, or the first inserted block's. */
  key: string;
  op: "replace" | "insert" | "delete";
  targetId: string | null;
  anchorId: string | null;
  placement: BlockPlacement | null;
  before: unknown;
  after: unknown;
};

export type SuggestionsPayload = {
  suggestions: SuggestionDTO[];
  rights: SuggestionRights;
  /** Whether commenters may suggest here (the page's setting). */
  commenterSuggestions: boolean;
  /**
   * The viewer's own suggestions here that were accepted, rejected or withdrawn lately, by id.
   * A suggesting session starts its copy afresh when one appears (see editor/suggest/session).
   */
  recentlyResolved: string[];
};
