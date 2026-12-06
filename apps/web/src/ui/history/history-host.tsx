"use client";

import type { PageMeta } from "@/ui/app/topbar";
import { ErrorBoundary } from "@/ui/error-boundary";
import { useToast } from "@/ui/toast";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { setVersionParam } from "./api";

const HistoryModal = dynamic(() => import("./history-modal"), { ssr: false });

function HistoryCrash() {
  const { toast } = useToast();
  useEffect(() => {
    toast("Page history could not be opened. Please try again.", { tone: "error" });
    setVersionParam(null);
  }, []);
  return null;
}

/**
 * Opens page history whenever the URL carries `?version=<id>` (or `?version=current`), and
 * refreshes the page's server data when its document is replaced elsewhere, e.g. by a restore
 * in another tab. The editor itself receives the new content over its Yjs connection.
 */
export function HistoryHost({ page }: { page: PageMeta | null }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const versionId = params.get("version");
  const pageId = page?.id ?? null;

  useEffect(() => {
    if (!pageId) return;
    const onReplaced = (event: Event) => {
      const detail = (event as CustomEvent<{ pageId?: string } | null>).detail;
      if (detail?.pageId !== pageId) return;
      router.refresh();
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
    };
    window.addEventListener("easel:document-replaced", onReplaced);
    return () => window.removeEventListener("easel:document-replaced", onReplaced);
  }, [pageId, router]);

  if (!versionId || !page || pathname.split("/")[1] !== page.id) return null;
  return (
    <ErrorBoundary label="Page history" resetKey={versionId} fallback={() => <HistoryCrash />}>
      <HistoryModal key={page.id} page={page} versionId={versionId} />
    </ErrorBoundary>
  );
}
