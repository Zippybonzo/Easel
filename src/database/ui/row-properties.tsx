"use client";

import { apiGet, apiPatch } from "@/lib/fetcher";
import { useWorkspace } from "@/ui/app/providers";
import { Skeleton } from "@/ui/skeleton";
import { useEffect, useMemo, useState } from "react";
import { useDatabaseData } from "../store";
import type { DatabaseDTO, RowDTO } from "../types";
import { DatabaseContext } from "./context";
import { PropertiesStrip } from "./properties-strip";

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
  const store = useDatabaseData(databaseId);
  const [row, setRow] = useState<RowDTO | null>(null);

  useEffect(() => {
    const found = store.rows.find((r) => r.id === pageId);
    if (found) setRow(found);
    else
      apiGet<{ row: RowDTO }>(`/api/rows/${pageId}`)
        .then((r) => setRow(r.row))
        .catch(() => {});
  }, [store.rows, pageId]);

  if (!store.database || !row) return <Skeleton className="h-24 w-full" />;

  return (
    <DatabaseContext.Provider
      value={{
        database: store.database,
        members: store.members,
        pageRefs: new Map(),
        fileRefs: new Map(),
        currentUserId: user.id,
        readOnly: !!readOnly,
        updateValue: async (id, propertyId, value) => {
          setRow((prev) =>
            prev ? { ...prev, values: { ...prev.values, [propertyId]: value } } : prev,
          );
          await apiPatch(`/api/rows/${id}/values`, { values: { [propertyId]: value } });
          store.reloadRows();
        },
        openRow: () => {},
        refresh: store.refresh,
        reloadRows: () => store.reloadRows(),
        registerPageRefs: () => {},
      }}
    >
      <PropertiesStrip store={store} row={row} />
    </DatabaseContext.Provider>
  );
}
