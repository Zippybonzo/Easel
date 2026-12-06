"use client";

import { apiGet } from "@/lib/fetcher";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DatabaseDTO, RowDTO } from "../../types";
import type { FileRefLite, PageRefLite } from "../../ui/context";

/** Titles of related pages and names of attached files for the rows a widget shows. */
export function useRowRefs(database: DatabaseDTO | null, rows: RowDTO[]) {
  const [pageRefs, setPageRefs] = useState(new Map<string, PageRefLite>());
  const [fileRefs, setFileRefs] = useState(new Map<string, FileRefLite>());
  const requestedPages = useRef(new Set<string>());
  const requestedFiles = useRef(new Set<string>());

  const registerPageRefs = useCallback((ids: string[]) => {
    const missing = [...new Set(ids)].filter((id) => id && !requestedPages.current.has(id));
    if (!missing.length) return;
    for (const id of missing) requestedPages.current.add(id);
    apiGet<{ pages: PageRefLite[] }>(`/api/pages/lookup?ids=${missing.join(",")}`)
      .then((r) => {
        if (!r.pages.length) return;
        setPageRefs((prev) => {
          const next = new Map(prev);
          for (const p of r.pages) next.set(p.id, p);
          return next;
        });
      })
      .catch(() => {
        for (const id of missing) requestedPages.current.delete(id);
      });
  }, []);

  useEffect(() => {
    if (!database) return;
    const types = new Map(database.properties.map((p) => [p.id, p.type]));
    const pages = new Set<string>();
    const files = new Set<string>();
    for (const row of rows)
      for (const [propertyId, value] of Object.entries(row.values)) {
        if (!Array.isArray(value)) continue;
        const type = types.get(propertyId);
        if (type === "relation") for (const v of value) pages.add(String(v));
        if (type === "files")
          for (const v of value) if (!requestedFiles.current.has(String(v))) files.add(String(v));
      }
    if (pages.size) registerPageRefs([...pages]);
    if (!files.size) return;
    const missing = [...files];
    for (const id of missing) requestedFiles.current.add(id);
    apiGet<{ files: FileRefLite[] }>(`/api/files/lookup?ids=${missing.join(",")}`)
      .then((r) => {
        if (!r.files.length) return;
        setFileRefs((prev) => {
          const next = new Map(prev);
          for (const f of r.files) next.set(f.id, f);
          return next;
        });
      })
      .catch(() => {
        for (const id of missing) requestedFiles.current.delete(id);
      });
  }, [rows, database?.properties, registerPageRefs]);

  return { pageRefs, fileRefs, registerPageRefs };
}
