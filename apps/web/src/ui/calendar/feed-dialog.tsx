"use client";

import { ApiError, apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { useConfirm } from "@/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogHeader } from "@/ui/dialog";
import { useToast } from "@/ui/toast";
import { useCallback, useEffect, useState } from "react";
import { FeedUrlBox } from "./feed-url";

type Feed = {
  id: string;
  kind: "private" | "public";
  createdAt: string;
  lastAccessedAt: string | null;
  mine: boolean;
};

const COPY = {
  private: {
    title: "Private link",
    description:
      "Shows what you can see in this calendar, always as you. Add it to Google or Apple Calendar. Anyone with the link can read it, so don’t share it.",
  },
  public: {
    title: "Public link",
    description:
      "Anyone with the link can see the dates of pages that are published or shared publicly. Nothing else is included.",
  },
} as const;

export function CalendarFeedDialog({
  viewId,
  open,
  onOpenChange,
}: {
  viewId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const [feeds, setFeeds] = useState<Feed[] | null>(null);
  const [canPublish, setCanPublish] = useState(false);
  const [revealed, setRevealed] = useState<Partial<Record<"private" | "public", string>>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiGet<{ feeds: Feed[]; canPublish: boolean }>(
        `/api/calendar/feeds?viewId=${encodeURIComponent(viewId)}`,
      );
      setFeeds(res.feeds);
      setCanPublish(res.canPublish);
    } catch {
      setFeeds([]);
    }
  }, [viewId]);

  useEffect(() => {
    if (!open) return;
    setRevealed({});
    setFeeds(null);
    load();
  }, [open, load]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
      await load();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not update the calendar link", {
        tone: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  const section = (kind: "private" | "public") => {
    const feed = feeds?.find((f) => f.kind === kind);
    const url = revealed[kind];
    return (
      <section key={kind} className="mb-6 last:mb-0">
        <h3 className="text-[14px] font-semibold">{COPY[kind].title}</h3>
        <p className="mb-2 mt-0.5 text-[13px] leading-[18px] text-[var(--text-secondary)] [text-wrap:pretty]">
          {COPY[kind].description}
        </p>
        {url ? <FeedUrlBox url={url} /> : null}
        {!url && feed ? (
          <p className="mb-2 text-[13px] text-[var(--text-secondary)]" suppressHydrationWarning>
            Active since {relativeTime(feed.createdAt)}
            {feed.lastAccessedAt
              ? `, last used ${relativeTime(feed.lastAccessedAt)}`
              : ", not used yet"}
            .
          </p>
        ) : null}
        <div className="mt-2 flex gap-2">
          {feed ? (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  const ok = await confirm({
                    title: "Generate a new link?",
                    description: "The current link stops working in every calendar that uses it.",
                    confirmLabel: "Generate new link",
                    destructive: false,
                  });
                  if (!ok) return;
                  await run(async () => {
                    const res = await apiPost<{ url: string }>(
                      `/api/calendar/feeds/${feed.id}/rotate`,
                    );
                    setRevealed((r) => ({ ...r, [kind]: res.url }));
                  });
                }}
              >
                Generate new link
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={busy}
                onClick={async () => {
                  const ok = await confirm({
                    title: `Turn off the ${kind} link?`,
                    description: "Calendars that follow it will stop updating.",
                    confirmLabel: "Turn off link",
                  });
                  if (!ok) return;
                  await run(async () => {
                    await apiDelete(`/api/calendar/feeds/${feed.id}`);
                    setRevealed((r) => ({ ...r, [kind]: undefined }));
                  });
                }}
              >
                Turn off
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="primary"
              disabled={busy || feeds === null}
              onClick={() =>
                run(async () => {
                  const res = await apiPost<{ url: string }>("/api/calendar/feeds", {
                    viewId,
                    kind,
                  });
                  setRevealed((r) => ({ ...r, [kind]: res.url }));
                })
              }
            >
              Create link
            </Button>
          )}
        </div>
      </section>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent maxWidth={520}>
        <DialogHeader
          title="Subscribe to calendar"
          description="Follow this view in another calendar app."
        />
        <DialogBody>
          {section("private")}
          {canPublish ? section("public") : null}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
