"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Home is rendered on the server, so a page moved to Trash from the sidebar (or an empty one
 * discarded on the way out) would otherwise linger in Jump back in and Favourites, one click
 * from a page that is gone. Re-reads Home when that happens.
 */
export function RefreshOnTrash() {
  const router = useRouter();
  useEffect(() => {
    const onTrashed = () => router.refresh();
    window.addEventListener("easel:page-trashed", onTrashed);
    return () => window.removeEventListener("easel:page-trashed", onTrashed);
  }, [router]);
  return null;
}
