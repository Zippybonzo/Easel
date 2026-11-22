"use client";

import type { SuggestionDTO } from "@/suggestions/types";
import { createContext, useContext } from "react";
import type { DatabaseDTO, PropertyDTO, RowDTO } from "../types";

export type DatabaseMember = { id: string; name: string; avatarUrl: string | null };
export type PageRefLite = { id: string; title: string; icon: any; archived?: true };
export type FileRefLite = { id: string; name: string; mime: string };

export type DatabaseContextValue = {
  database: DatabaseDTO;
  members: DatabaseMember[];
  pageRefs: Map<string, PageRefLite>;
  fileRefs: Map<string, FileRefLite>;
  currentUserId: string;
  /** The database's structure and, outside Suggesting, its cells can't be changed. */
  readOnly: boolean;
  /**
   * Suggesting mode (docs/suggestions.md): cell edits, new rows and removals become suggestions
   * (the store sends them there), so cells take edits even where `readOnly` is set.
   */
  suggesting?: boolean;
  /** Open suggestions on this database's rows, for cells and the review panel. */
  suggestions?: DatabaseSuggestions;
  updateValue: (pageId: string, propertyId: string, value: unknown) => Promise<void>;
  openRow: (pageId: string, mode?: "side" | "center" | "full") => void;
  refresh: () => void;
  /** Re-runs the view's query without the loading state, for after rows were added or removed. */
  reloadRows: () => Promise<void>;
  /** A row the current view has loaded. Stable, so reading it does not re-render anything. */
  rowById: (id: string) => RowDTO | undefined;
  /** Every row the current view has loaded, read on demand (absent outside a database view). */
  loadedRows?: () => RowDTO[];
  /** Whether those are every row of the database: no filter, search or paging hides any. */
  rowsComplete?: () => boolean;
  /** Writes many cells at once, optimistically. */
  writeCells: (updates: { pageId: string; values: Record<string, unknown> }[]) => Promise<unknown>;
  registerPageRefs: (ids: string[]) => void;
  ownerPageId?: string | null;
};

export type DatabaseSuggestions = {
  /** By `rowId:propertyId`. */
  byCell: Map<string, SuggestionDTO[]>;
  /** Rows someone suggested removing. */
  removing: Map<string, SuggestionDTO[]>;
  all: SuggestionDTO[];
  canResolve: boolean;
  resolve: (id: string, action: "accept" | "reject") => Promise<void>;
};

export const DatabaseContext = createContext<DatabaseContextValue | null>(null);

export const useDatabase = () => {
  const ctx = useContext(DatabaseContext);
  if (!ctx) throw new Error("useDatabase must be used inside a DatabaseContext provider");
  return ctx;
};

export const propertyById = (database: DatabaseDTO, id: string): PropertyDTO | undefined =>
  database.properties.find((p) => p.id === id);

export const titleOf = (database: DatabaseDTO, row: RowDTO): string => row.title || "Untitled";
