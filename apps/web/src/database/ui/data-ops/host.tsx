"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import type { DatabaseStore } from "../../store";
import { OPEN_EVENT, type OpenRequest } from "./api";

const DataOpsDialog = dynamic(() => import("./dialog"), { ssr: false });

/** Opens the data operations dialog for this database when something asks for it. */
export function DataOpsHost({ store }: { store: DatabaseStore }) {
  const [request, setRequest] = useState<OpenRequest | null>(null);
  const databaseId = store.database?.pageId;

  useEffect(() => {
    const open = (e: Event) => {
      const detail = (e as CustomEvent<OpenRequest>).detail;
      if (detail?.databaseId && detail.databaseId === databaseId) setRequest(detail);
    };
    window.addEventListener(OPEN_EVENT, open);
    return () => window.removeEventListener(OPEN_EVENT, open);
  }, [databaseId]);

  if (!request || !store.database) return null;
  return <DataOpsDialog store={store} request={request} onClose={() => setRequest(null)} />;
}
