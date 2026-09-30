"use client";

import { ApiError, apiDelete, apiGet, apiPost } from "@/lib/fetcher";
import { relativeTime } from "@/lib/time";
import { Button } from "@/ui/button";
import { useToast } from "@/ui/toast";
import { useEffect, useState } from "react";
import { FeedUrlBox } from "./feed-url";

type Feed = {
  id: string;
  kind: "private" | "public";
  databaseTitle: string;
  viewName: string;
  createdAt: string;
  lastAccessedAt: string | null;
  mine: boolean;
};

export function CalendarFeedsList() {
  const { toast } = useToast();
  const [feeds, setFeeds] = useState<Feed[] | null>(null);
  const [revealed, setRevealed] = useState<Record<string, string>>({});

  const load = () =>
    apiGet<{ feeds: Feed[] }>("/api/calendar/feeds")
      .then((res) => setFeeds(res.feeds))
      .catch(() => setFeeds([]));
  useEffect(() => {
    load();
  }, []);

  const fail = (error: unknown) =>
    toast(error instanceof ApiError ? error.message : "Something went wrong", { tone: "error" });

  return (
    <div>
      <p className="mb-3 text-[13px] text-[var(--text-secondary)]">
        Calendar links let other apps follow a database calendar. Private links always show what you
        can see.
      </p>
      {feeds === null ? null : feeds.length === 0 ? (
        <p className="text-[13px] text-[var(--text-tertiary)]">
          You have no calendar links. Use "Subscribe" in a calendar view's menu to create one.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-[var(--border)]">
          {feeds.map((feed) => (
            <li key={feed.id} className="py-2.5">
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-medium">
                    {feed.databaseTitle} · {feed.viewName}
                  </div>
                  <div className="text-[12px] text-[var(--text-tertiary)]">
                    {feed.kind === "public" ? "Public" : "Private"} · created{" "}
                    {relativeTime(feed.createdAt)}
                    {feed.lastAccessedAt
                      ? ` · last used ${relativeTime(feed.lastAccessedAt)}`
                      : " · not used yet"}
                    {feed.mine ? "" : " · by another admin"}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    try {
                      const res = await apiPost<{ url: string }>(
                        `/api/calendar/feeds/${feed.id}/rotate`,
                      );
                      setRevealed((r) => ({ ...r, [feed.id]: res.url }));
                      load();
                    } catch (error) {
                      fail(error);
                    }
                  }}
                >
                  Generate new
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    try {
                      await apiDelete(`/api/calendar/feeds/${feed.id}`);
                      load();
                    } catch (error) {
                      fail(error);
                    }
                  }}
                >
                  Revoke
                </Button>
              </div>
              {revealed[feed.id] ? (
                <div className="mt-2">
                  <FeedUrlBox url={revealed[feed.id]!} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
