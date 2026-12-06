"use client";

import dynamic from "next/dynamic";
import { useMailDatabaseId } from "./unread";

const EmailPanel = dynamic(() => import("./email-panel").then((m) => m.EmailPanel), {
  ssr: false,
  loading: () => (
    <div className="mt-4 h-[180px] animate-pulse rounded-[10px] bg-[var(--bg-secondary)]" />
  ),
});

/**
 * Where an email's page shows the email. Every page of every database renders this; it is
 * nothing (and loads nothing) unless the page is an email: in the member's own Mail database,
 * or (`mailRow`, known on the server) someone else's email shared with them.
 */
export function MailEmailSlot({
  pageId,
  databaseId,
  mailRow,
}: {
  pageId: string;
  databaseId: string;
  mailRow?: boolean;
}) {
  const mailDatabaseId = useMailDatabaseId();
  if (!mailRow && (!mailDatabaseId || mailDatabaseId !== databaseId)) return null;
  return <EmailPanel pageId={pageId} />;
}
