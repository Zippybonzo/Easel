"use client";

import { apiGet, apiPatch } from "@/lib/fetcher";
import { useWorkspace } from "@/ui/app/providers";
import { PageDiscussion } from "@/ui/comments/page-discussion";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { normalizeRowLayout } from "../row-layout";
import { useDatabaseData } from "../store";
import type { RowDTO } from "../types";
import {
  DatabaseContext,
  type DatabaseContextValue,
  type FileRefLite,
  type PageRefLite,
} from "./context";
import { PropertiesStrip } from "./properties-strip";
import { RowLayoutView } from "./row-layout-view";

const LOADING_LAYOUT = {
  sections: [
    { id: "loading", type: "properties" as const, propertyIds: ["__loading"] },
    { id: "content" as const, type: "content" as const },
  ],
  structure: "simple" as const,
  panel: [],
  options: { propertyIcons: true, fullWidth: false },
};

const noRow = () => undefined;
const noWrites = async () => {};
const NO_PAGE_REFS = new Map<string, PageRefLite>();
const NO_FILE_REFS = new Map<string, FileRefLite>();

export function RowProperties({
  pageId,
  databaseId,
  readOnly,
  initialRow,
  children,
}: {
  pageId: string;
  databaseId: string;
  readOnly?: boolean;
  /** The row's values as the server rendered them with the page; skips the first fetch. */
  initialRow?: RowDTO | null;
  /** The page body. Rendered from the database's row layout, in its own place. */
  children?: ReactNode;
}) {
  const { user } = useWorkspace();
  const { toast } = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const store = useDatabaseData(databaseId, {
    readOnly: !!readOnly,
    queryRows: false,
    onError: (message) => toastRef.current(message, { tone: "error" }),
  });
  const seeded = initialRow?.id === pageId ? initialRow : null;
  const [row, setRow] = useState<RowDTO | null>(seeded);
  const [version, setVersion] = useState(0);
  const skipFirstFetch = useRef(!!seeded);
  const rowRef = useRef(row);
  rowRef.current = row;
  const edits = useRef(new Map<string, number>());
  const firstSchema = useRef<string | null>(null);
  const properties = store.database?.properties;

  useEffect(() => {
    if (skipFirstFetch.current) {
      skipFirstFetch.current = false;
      return;
    }
    let live = true;
    apiGet<{ row: RowDTO | null }>(`/api/rows/${pageId}`)
      .then((r) => {
        if (live && r.row) setRow(r.row);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [pageId, version]);

  // A schema change (a property added, removed or retyped) can change what the row's values
  // mean, so they are fetched again; the same schema arriving afresh (a refresh after the
  // seeded copy) changes nothing and fetches nothing.
  const schemaKey = properties
    ? properties.map((p) => `${p.id}:${p.type}:${JSON.stringify(p.config ?? null)}`).join("|")
    : null;
  useEffect(() => {
    if (schemaKey === null) return;
    if (firstSchema.current === null) {
      firstSchema.current = schemaKey;
      return;
    }
    if (firstSchema.current === schemaKey) return;
    firstSchema.current = schemaKey;
    setVersion((v) => v + 1);
  }, [schemaKey]);

  const updateValue = useCallback(async (id: string, propertyId: string, value: unknown) => {
    const key = `${id}:${propertyId}`;
    const seq = (edits.current.get(key) ?? 0) + 1;
    edits.current.set(key, seq);
    const previous = rowRef.current?.id === id ? rowRef.current.values[propertyId] : undefined;
    const patch = (next: unknown) =>
      setRow((prev) =>
        prev?.id === id ? { ...prev, values: { ...prev.values, [propertyId]: next } } : prev,
      );
    patch(value);
    try {
      const res = await apiPatch<{ row: RowDTO | null }>(`/api/rows/${id}/values`, {
        values: { [propertyId]: value },
      });
      const saved = res.row;
      if (saved && edits.current.get(key) === seq)
        setRow((prev) => (prev?.id === saved.id ? { ...prev, ...saved } : prev));
    } catch (e) {
      if (edits.current.get(key) === seq) patch(previous);
      toastRef.current((e as Error).message || "That change could not be saved", {
        tone: "error",
      });
    }
  }, []);

  const reloadRows = useCallback(async () => setVersion((v) => v + 1), []);

  const contextValue = useMemo<DatabaseContextValue | null>(
    () =>
      store.database
        ? {
            database: store.database,
            members: store.members,
            pageRefs: NO_PAGE_REFS,
            fileRefs: NO_FILE_REFS,
            currentUserId: user.id,
            readOnly: !!readOnly,
            updateValue,
            openRow: () => {},
            refresh: store.refresh,
            reloadRows,
            rowById: noRow,
            writeCells: noWrites,
            registerPageRefs: () => {},
          }
        : null,
    [store.database, store.members, user.id, readOnly, updateValue, store.refresh, reloadRows],
  );

  const layout = useMemo(
    () =>
      store.database
        ? normalizeRowLayout(store.database.rowLayout, store.database.properties)
        : LOADING_LAYOUT,
    [store.database],
  );

  const wide = layout.options.fullWidth;
  const hosted = !!children;
  useEffect(() => {
    if (!hosted) return;
    window.dispatchEvent(
      new CustomEvent("easel:row-layout", { detail: { pageId, fullWidth: wide } }),
    );
  }, [hosted, pageId, wide]);

  if (!children) {
    if (!contextValue || !row) return <Skeleton className="h-24 w-full" />;
    return (
      <DatabaseContext.Provider value={contextValue}>
        <PropertiesStrip store={store} row={row} />
      </DatabaseContext.Provider>
    );
  }

  return (
    <DatabaseContext.Provider value={contextValue}>
      <RowLayoutView
        layout={layout}
        content={children}
        discussion={<PageDiscussion pageId={pageId} readOnly={readOnly} />}
        group={(ids, section) =>
          !contextValue || !row ? (
            <Skeleton className="h-24 w-full" />
          ) : (
            <PropertiesStrip
              store={store}
              row={row}
              propertyIds={ids}
              showIcons={layout.options.propertyIcons}
              controls={section?.id === layout.sections.find((s) => s.type === "properties")?.id}
            />
          )
        }
      />
    </DatabaseContext.Provider>
  );
}
