"use client";

import { debounce } from "@/lib/debounce";
import { ApiError, apiGet, apiPost } from "@/lib/fetcher";
import type { UnsplashPage, UnsplashPhoto } from "@/server/unsplash";
import { Loader2 } from "@/ui/icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "./button";
import { EmptyState } from "./empty-state";
import type { CoverValue } from "./gradients";
import { Input } from "./inputs";
import { Skeleton } from "./skeleton";

type LoadError = { message: string; retryable: boolean };

const describeError = (error: unknown): LoadError => {
  if (error instanceof ApiError) {
    if (error.code === "unsplash_not_configured")
      return {
        message: "Unsplash isn’t set up yet. Add an UNSPLASH_ACCESS_KEY secret to enable it.",
        retryable: false,
      };
    return { message: error.message, retryable: true };
  }
  return { message: "Couldn’t load photos. Check your connection and try again.", retryable: true };
};

export function UnsplashPicker({ onChange }: { onChange: (cover: CoverValue) => void }) {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [photos, setPhotos] = useState<UnsplashPhoto[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<LoadError | null>(null);
  const request = useRef(0);
  const scroller = useRef<HTMLDivElement | null>(null);
  const sentinel = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async (text: string, nextPage: number) => {
    const id = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ query: text, page: String(nextPage) });
      const res = await apiGet<UnsplashPage>(`/api/unsplash/search?${params}`);
      if (id !== request.current) return;
      setPhotos((prev) =>
        nextPage === 1
          ? res.photos
          : [...prev, ...res.photos.filter((p) => !prev.some((q) => q.id === p.id))],
      );
      setHasMore(res.hasMore);
      setPage(nextPage);
    } catch (e) {
      if (id !== request.current) return;
      setError(describeError(e));
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, []);

  const search = useMemo(
    () =>
      debounce((text: string) => {
        const next = text.trim();
        setQuery(next);
        setPhotos([]);
        setHasMore(false);
        setPage(1);
        load(next, 1);
      }, 300),
    [load],
  );

  useEffect(() => {
    load("", 1);
  }, [load]);

  useEffect(() => () => search.cancel(), [search]);

  useEffect(() => {
    const root = scroller.current;
    const node = sentinel.current;
    if (!root || !node || !hasMore || loading || error) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) load(query, page + 1);
      },
      { root, rootMargin: "0px 0px 160px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loading, error, photos.length, query, page, load]);

  const pick = (photo: UnsplashPhoto) => {
    onChange({
      type: "external",
      url: photo.cover,
      position: 50,
      credit: { source: "unsplash", name: photo.author.name, url: photo.author.url },
    });
    apiPost(`/api/unsplash/photos/${encodeURIComponent(photo.id)}/download`, {
      ixid: photo.ixid,
    }).catch(() => {});
  };

  const retry = () => load(query, photos.length ? page + 1 : 1);

  return (
    <div className="flex flex-col gap-2 p-3">
      <Input
        autoFocus
        aria-label="Search Unsplash"
        placeholder="Search for an image…"
        value={input}
        onChange={(e) => {
          setInput(e.target.value);
          search(e.target.value);
        }}
      />

      <div
        ref={scroller}
        className="easel-scroll max-h-[320px] overflow-y-auto overscroll-contain"
        aria-busy={loading || undefined}
      >
        {photos.length === 0 && error ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <p className="max-w-[320px] text-[13px] text-[var(--text-secondary)] [text-wrap:pretty]">
              {error.message}
            </p>
            {error.retryable ? (
              <Button size="sm" variant="outline" onClick={retry}>
                Try again
              </Button>
            ) : null}
          </div>
        ) : photos.length === 0 && loading ? (
          <div className="grid grid-cols-3 gap-1.5">
            {Array.from({ length: 9 }).map((_, i) => (
              <Skeleton key={i} className="aspect-[16/10] w-full" />
            ))}
          </div>
        ) : photos.length === 0 ? (
          <EmptyState
            compact
            title={query ? `No photos match “${query}”` : "No photos to show"}
            description={query ? "Try a different search." : undefined}
          />
        ) : (
          <>
            <div className="grid grid-cols-3 gap-1.5">
              {photos.map((photo) => (
                <div
                  key={photo.id}
                  className="group relative aspect-[16/10] overflow-hidden rounded-[6px]"
                  style={{ background: photo.color }}
                >
                  <button
                    type="button"
                    aria-label={photo.alt || `Photo by ${photo.author.name}`}
                    onClick={() => pick(photo)}
                    className="absolute inset-0 outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]"
                  >
                    <img
                      src={photo.thumb}
                      alt={photo.alt}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  </button>
                  <div
                    className="easel-hover-reveal pointer-events-none absolute inset-x-0 bottom-0 truncate px-2 pb-1 pt-5 text-[11px] text-white"
                    style={{
                      background: "linear-gradient(to top, rgba(0,0,0,0.55), rgba(0,0,0,0))",
                    }}
                  >
                    Photo by{" "}
                    <a
                      href={photo.author.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="pointer-events-auto hover:underline"
                    >
                      {photo.author.name}
                    </a>
                  </div>
                </div>
              ))}
            </div>
            {error ? (
              <span className="flex flex-wrap items-center justify-center gap-1 py-2 text-center text-[13px] text-[var(--text-secondary)]">
                {error.message}
                {error.retryable ? (
                  <Button size="xs" variant="subtle" onClick={retry}>
                    Retry
                  </Button>
                ) : null}
              </span>
            ) : hasMore ? (
              <div ref={sentinel} className="flex h-8 items-center justify-center">
                {loading ? (
                  <Loader2
                    size={14}
                    className="easel-spin text-[var(--text-tertiary)]"
                    aria-label="Loading more photos"
                  />
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>

      <a
        href="https://unsplash.com/?utm_source=easel&utm_medium=referral"
        target="_blank"
        rel="noopener noreferrer"
        className="easel-hover self-start text-[12px] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:underline"
      >
        Photos from Unsplash
      </a>
    </div>
  );
}
