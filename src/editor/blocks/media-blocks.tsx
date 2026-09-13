"use client";

import { apiGet } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { Input } from "@/ui/inputs";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { ExternalLink, Link2, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";

export const EMBED_ALLOWLIST = [
  "youtube.com",
  "youtu.be",
  "vimeo.com",
  "figma.com",
  "codepen.io",
  "google.com/maps",
  "open.spotify.com",
  "twitter.com",
  "x.com",
  "loom.com",
  "miro.com",
  "soundcloud.com",
  "docs.google.com",
];

export function normaliseEmbedUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.hostname.includes("youtube.com") && url.searchParams.get("v"))
      return `https://www.youtube.com/embed/${url.searchParams.get("v")}`;
    if (url.hostname === "youtu.be") return `https://www.youtube.com/embed${url.pathname}`;
    if (url.hostname.includes("vimeo.com") && /^\/\d+$/.test(url.pathname))
      return `https://player.vimeo.com/video${url.pathname}`;
    if (url.hostname.includes("figma.com"))
      return `https://www.figma.com/embed?embed_host=easel&url=${encodeURIComponent(raw)}`;
    if (url.hostname.includes("open.spotify.com"))
      return raw.replace("open.spotify.com/", "open.spotify.com/embed/");
    return raw;
  } catch {
    return raw;
  }
}

export const Embed = createReactBlockSpec(
  {
    type: "embed",
    propSchema: { ...defaultProps, url: { default: "" }, height: { default: 420 } },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const [draft, setDraft] = useState("");
      const [failed, setFailed] = useState(false);

      if (!block.props.url)
        return (
          <form
            contentEditable={false}
            className="flex items-center gap-2 rounded-[4px] bg-[var(--bg-hover)] px-3 py-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (draft.trim()) editor.updateBlock(block, { props: { url: draft.trim() } } as any);
            }}
          >
            <Link2 size={16} className="text-[var(--text-tertiary)]" />
            <Input
              placeholder="Paste a link to embed…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="bg-transparent"
            />
            <Button size="sm" variant="primary" type="submit">
              Embed
            </Button>
          </form>
        );

      const src = normaliseEmbedUrl(block.props.url);
      const allowed = EMBED_ALLOWLIST.some((d) => src.includes(d)) || src.startsWith("https://");

      return (
        <figure contentEditable={false} className="relative my-1">
          {allowed && !failed ? (
            <iframe
              src={src}
              title="Embed"
              height={block.props.height}
              className="w-full rounded-[4px] border border-[var(--border)]"
              allow="accelerometer; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
              referrerPolicy="no-referrer"
              loading="lazy"
              onError={() => setFailed(true)}
            />
          ) : (
            <a
              href={block.props.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 rounded-[4px] border border-[var(--border)] px-3 py-4 text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <ExternalLink size={15} />
              This site may not allow embedding — open it in a new tab
            </a>
          )}
        </figure>
      );
    },
  },
);

export const Bookmark = createReactBlockSpec(
  {
    type: "bookmark",
    propSchema: {
      ...defaultProps,
      url: { default: "" },
      title: { default: "" },
      description: { default: "" },
      imageUrl: { default: "" },
      favicon: { default: "" },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const [draft, setDraft] = useState("");
      const [loading, setLoading] = useState(false);

      useEffect(() => {
        if (!block.props.url || block.props.title) return;
        setLoading(true);
        apiGet<{ title: string; description: string; imageUrl: string; favicon: string }>(
          `/api/bookmark?url=${encodeURIComponent(block.props.url)}`,
        )
          .then((meta) => editor.updateBlock(block, { props: meta } as any))
          .catch(() => {})
          .finally(() => setLoading(false));
      }, [block.props.url, block.props.title]);

      if (!block.props.url)
        return (
          <form
            contentEditable={false}
            className="flex items-center gap-2 rounded-[4px] bg-[var(--bg-hover)] px-3 py-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (draft.trim()) editor.updateBlock(block, { props: { url: draft.trim() } } as any);
            }}
          >
            <Link2 size={16} className="text-[var(--text-tertiary)]" />
            <Input
              placeholder="Paste a link to bookmark…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="bg-transparent"
            />
            <Button size="sm" variant="primary" type="submit">
              Create bookmark
            </Button>
          </form>
        );

      return (
        <a
          contentEditable={false}
          href={block.props.url}
          target="_blank"
          rel="noopener noreferrer"
          className="my-1 flex overflow-hidden rounded-[4px] border border-[var(--border)] transition-colors hover:bg-[var(--bg-hover)]"
        >
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-1 p-3">
            <div className="truncate text-[14px] font-medium">
              {loading ? "Loading…" : block.props.title || block.props.url}
            </div>
            {block.props.description ? (
              <div className="line-clamp-2 text-[12px] text-[var(--text-secondary)]">
                {block.props.description}
              </div>
            ) : null}
            <div className="flex items-center gap-1.5 text-[12px] text-[var(--text-tertiary)]">
              {block.props.favicon ? (
                <img src={block.props.favicon} alt="" className="h-3.5 w-3.5 rounded-[2px]" />
              ) : (
                <Link2 size={12} />
              )}
              <span className="truncate">{block.props.url}</span>
            </div>
          </div>
          {block.props.imageUrl ? (
            <img
              src={block.props.imageUrl}
              alt=""
              className="hidden h-[110px] w-[180px] shrink-0 object-cover sm:block"
            />
          ) : null}
          {loading ? (
            <span className="flex w-10 items-center justify-center">
              <Loader2 size={14} className="animate-spin text-[var(--text-tertiary)]" />
            </span>
          ) : null}
        </a>
      );
    },
  },
);
