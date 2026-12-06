"use client";

import type { AccountDTO, LabelDTO, SnippetDTO } from "@/lib/mail/types";
import { MOBILE_QUERY, useMediaQuery } from "@/lib/use-media-query";
import { useEffect } from "react";
import { useComposeWindows } from "./compose-store";
import { ComposeWindowView } from "./compose-window";
import { hasPendingSends } from "./send";

/**
 * Mount once on the mail screen. Renders every open compose window: the one in front sits in
 * the bottom-right corner (a sheet on a phone, a modal when expanded) and the others fold into
 * title bars along the bottom edge. Windows stay mounted while folded, so nothing is lost.
 */
export function ComposeHost({
  accounts,
  snippets,
  labels,
  onSent,
  onDraftsChanged,
}: {
  accounts: AccountDTO[];
  snippets: SnippetDTO[];
  labels?: LabelDTO[];
  onSent?: () => void;
  onDraftsChanged?: () => void;
}) {
  const windows = useComposeWindows();
  const mobile = useMediaQuery(MOBILE_QUERY);

  // A message in its undo window has not left yet: leaving the page now would lose it.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (!hasPendingSends()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  // Replies docked in an open email are drawn there (inline-compose.tsx), not in the corner.
  const corner = windows.filter((w) => w.inline === null);
  if (!corner.length) return null;
  // Same order every render, so folding and restoring never remounts a window (and loses
  // its editor); where each sits is CSS `order`: the front one in the corner, the rest leftwards.
  let folded = 0;
  return (
    <div
      // Above the open email's slide-over (z-40), under menus, popovers and confirms (z-50+).
      className="pointer-events-none fixed bottom-4 right-4 z-[45] flex flex-row-reverse items-end gap-3 max-md:bottom-0 max-md:right-0"
      data-compose-host
    >
      {corner.map((w) => (
        <ComposeWindowView
          key={w.id}
          win={w}
          accounts={accounts}
          snippets={snippets}
          labels={labels}
          onSent={onSent}
          onDraftsChanged={onDraftsChanged}
          mobile={mobile}
          position={w.minimised ? ++folded : 0}
        />
      ))}
    </div>
  );
}
