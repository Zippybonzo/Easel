"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

const MoveToDialog = dynamic(() => import("./move-to").then((m) => m.MoveToDialog), {
  ssr: false,
});

const OPEN_MOVE_TO = "easel:move-page";

/** Opens the Move to picker for a page from anywhere, such as a context menu. */
export function openMoveTo(pageId: string) {
  window.dispatchEvent(new CustomEvent(OPEN_MOVE_TO, { detail: pageId }));
}

export function MoveToHost() {
  const [pageId, setPageId] = useState<string | null>(null);

  useEffect(() => {
    const handler = (event: Event) => {
      const id = (event as CustomEvent<unknown>).detail;
      if (typeof id === "string") setPageId(id);
    };
    window.addEventListener(OPEN_MOVE_TO, handler);
    return () => window.removeEventListener(OPEN_MOVE_TO, handler);
  }, []);

  return pageId ? (
    <MoveToDialog pageId={pageId} open onOpenChange={(open) => !open && setPageId(null)} />
  ) : null;
}
