"use client";

import { apiGet } from "@/lib/fetcher";
import type { MailBootstrap } from "@/lib/mail/types";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { useComposeWindows } from "./compose/compose-store";

// The editor is heavy: it loads with the first compose window, never with the app.
const ComposeHost = dynamic(() => import("./compose/compose-host").then((m) => m.ComposeHost), {
  ssr: false,
});
import { mailBootstrapSnapshot, publishMailBootstrap } from "./unread";

/**
 * Compose windows live with the app, not the Mail screen: a reply started from an email's page
 * anywhere (a relation, search, a linked view) opens here and survives navigating away.
 */
export function MailComposeRoot() {
  const windows = useComposeWindows();
  const [boot, setBoot] = useState<MailBootstrap | null>(() => mailBootstrapSnapshot());
  const open = windows.length > 0;

  useEffect(() => {
    if (!open) return;
    const known = mailBootstrapSnapshot();
    if (known?.accounts.length) {
      setBoot(known);
      return;
    }
    void apiGet<MailBootstrap>("/api/mail/bootstrap?setup=1")
      .then((next) => {
        publishMailBootstrap(next);
        setBoot(next);
      })
      .catch(() => {});
  }, [open]);

  if (!open || !boot) return null;
  return (
    <ComposeHost
      accounts={boot.accounts.filter((a) => a.status === "active" && a.kind !== "retired")}
      snippets={boot.snippets}
      labels={boot.labels}
      onSent={() => window.dispatchEvent(new CustomEvent("easel:mail-changed"))}
      onDraftsChanged={() => window.dispatchEvent(new CustomEvent("easel:mail-changed"))}
    />
  );
}
