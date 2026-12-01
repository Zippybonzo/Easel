"use client";

import dynamic from "next/dynamic";
import { useMailDatabaseId } from "./unread";

const EmailPanel = dynamic(() => import("./email-panel").then((m) => m.EmailPanel), {
  ssr: false,
  loading: () => (
    <div className="mt-4 h-[180px] animate-pulse rounded-[10px] border border-[var(--border)] bg-[var(--bg-secondary)]" />
  ),
});

/**
 * Where an email's page shows the email. Every page of every database renders this; it is
 * nothing (and loads nothing) unless the page belongs to the member's own Mail database.
 */
export function MailEmailSlot({ pageId, databaseId }: { pageId: string; databaseId: string }) {
  const mailDatabaseId = useMailDatabaseId();
  if (!mailDatabaseId || mailDatabaseId !== databaseId) return null;
  return <EmailPanel pageId={pageId} />;
}
