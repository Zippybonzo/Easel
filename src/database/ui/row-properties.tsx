"use client";

import { apiGet, apiPatch } from "@/lib/fetcher";
import { useWorkspace } from "@/ui/app/providers";
import { Skeleton } from "@/ui/skeleton";
import { useToast } from "@/ui/toast";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDatabaseData } from "../store";
import type { RowDTO } from "../types";
import {
  DatabaseContext,
  type DatabaseContextValue,
  type FileRefLite,
  type PageRefLite,
} from "./context";
import { PropertiesStrip } from "./properties-strip";

const noRow = () => undefined;
const noWrites = async () => {};
const NO_PAGE_REFS = new Map<string, PageRefLite>();
const NO_FILE_REFS = new Map<string, FileRefLite>();

export function RowProperties({
  pageId,
  databaseId,
  readOnly,
}: {
  pageId: string;
  databaseId: string;
  readOnly?: boolean;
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
  const [row, setRow] = useState<RowDTO | null>(null);
  const [version, setVersion] = useState(0);
  const rowRef = useRef(row);
  rowRef.current = row;
  const edits = useRef(new Map<string, number>());
  const firstSchema = useRef<unknown>(null);
  const properties = store.database?.properties;

  useEffect(() => {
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

  useEffect(() => {
    if (!properties) return;
    if (!firstSchema.current) {
      firstSchema.current = properties;
      return;
    }
    setVersion((v) => v + 1);
  }, [properties]);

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

  if (!contextValue || !row) return <Skeleton className="h-24 w-full" />;

  return (
    <DatabaseContext.Provider value={contextValue}>
      <PropertiesStrip store={store} row={row} />
    </DatabaseContext.Provider>
  );
}
