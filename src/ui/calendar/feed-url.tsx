"use client";

import { Button } from "@/ui/button";
import { Input } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { Copy } from "lucide-react";

export const webcalUrl = (url: string) => url.replace(/^https?:\/\//, "webcal://");
export const googleUrl = (url: string) =>
  `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl(url))}`;

export function FeedUrlBox({ url }: { url: string }) {
  const { toast } = useToast();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Input
          readOnly
          value={url}
          onFocus={(e) => e.currentTarget.select()}
          className="font-mono text-[12px]"
        />
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              toast("Link copied");
            } catch {
              toast("Could not copy the link", { tone: "error" });
            }
          }}
        >
          <Copy size={14} /> Copy
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-[13px]">
        <a className="text-[var(--accent)] hover:underline" href={webcalUrl(url)}>
          Add to Apple Calendar
        </a>
        <a
          className="text-[var(--accent)] hover:underline"
          href={googleUrl(url)}
          target="_blank"
          rel="noreferrer"
        >
          Add to Google Calendar
        </a>
      </div>
      <p className="text-[12px] text-[var(--text-tertiary)]">
        Copy this link now. For security it can't be shown again, but you can generate a new one.
      </p>
    </div>
  );
}
