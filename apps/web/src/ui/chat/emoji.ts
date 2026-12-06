"use client";

import { apiGet } from "@/lib/fetcher";

/** The workspace's own emoji (name and file), fetched once a minute at most. */
let custom: { at: number; list: Promise<{ name: string; fileId: string }[]> } | null = null;

if (typeof window !== "undefined")
  window.addEventListener("easel:custom-emoji-changed", () => {
    custom = null;
  });

export function loadCustomEmoji(): Promise<{ name: string; fileId: string }[]> {
  if (!custom || Date.now() - custom.at > 60_000)
    custom = {
      at: Date.now(),
      list: apiGet<{ emoji: { name: string; fileId: string }[] }>("/api/workspace/emoji")
        .then((r) => r.emoji)
        .catch(() => {
          custom = null;
          return [];
        }),
    };
  return custom.list;
}
