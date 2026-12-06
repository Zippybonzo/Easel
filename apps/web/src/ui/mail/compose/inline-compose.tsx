"use client";

import type { AccountDTO, LabelDTO, SnippetDTO } from "@/lib/mail/types";
import { MOBILE_QUERY, useMediaQuery } from "@/lib/use-media-query";
import { inlineWindow, useComposeWindows } from "./compose-store";
import { ComposeWindowView } from "./compose-window";

/**
 * The reply docked under a conversation in the open email (Reply, Reply all and Forward from
 * the reader land here, not in the corner). Leaving the email hands a started reply to the
 * corner, so nothing written is lost (compose-window.tsx).
 */
export function InlineCompose({
  anchor,
  accounts,
  snippets,
  labels,
  onSent,
  onDraftsChanged,
}: {
  /** The conversation (thread id) the reply answers. */
  anchor: string;
  accounts: AccountDTO[];
  snippets: SnippetDTO[];
  labels?: LabelDTO[];
  onSent?: () => void;
  onDraftsChanged?: () => void;
}) {
  const win = inlineWindow(useComposeWindows(), anchor);
  const mobile = useMediaQuery(MOBILE_QUERY);
  if (!win) return null;
  return (
    <ComposeWindowView
      key={win.id}
      win={win}
      variant="inline"
      accounts={accounts}
      snippets={snippets}
      labels={labels}
      onSent={onSent}
      onDraftsChanged={onDraftsChanged}
      mobile={mobile}
      position={0}
    />
  );
}
