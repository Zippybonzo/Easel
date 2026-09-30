"use client";

import { apiGet } from "@/lib/fetcher";
import { EMBED_ORIGINS, httpUrl, normaliseEmbedUrl } from "@/lib/urls";
import { Button } from "@/ui/button";
import { Input } from "@/ui/inputs";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { ExternalLink, Link2, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import {
  EMBED_PROVIDERS,
  type EmbedProvider,
  embedSource,
  matchesProvider,
  providerOf,
} from "../embed-url";

export const EMBED_ALLOWLIST = EMBED_ORIGINS;
export { normaliseEmbedUrl };

function EmbedView({ block, editor }: { block: any; editor: any }) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [failed, setFailed] = useState(false);
  const provider = block.props.provider as string;
  const meta = provider ? EMBED_PROVIDERS[provider as EmbedProvider] : undefined;

  if (!block.props.url)
    return (
      <form
        contentEditable={false}
        className="flex flex-col gap-1.5 rounded-[6px] bg-[var(--bg-hover)] px-3 py-3"
        onSubmit={(e) => {
          e.preventDefault();
          const url = httpUrl(draft.trim());
          if (!url) return setError("Enter a valid link");
          if (meta && !matchesProvider(url, provider))
            return setError(`That doesn't look like a ${meta.name} link`);
          editor.updateBlock(block, {
            props: { url, provider: providerOf(url) ?? "" },
          } as any);
        }}
      >
        <div className="flex items-center gap-2">
          <Link2 size={16} className="shrink-0 text-[var(--text-tertiary)]" />
          <Input
            placeholder={meta ? `Paste a ${meta.name} link…` : "Paste a link to embed…"}
            value={draft}
            disabled={!editor.isEditable}
            onChange={(e) => {
              setDraft(e.target.value);
              setError("");
            }}
            className="bg-transparent"
          />
          <Button size="sm" variant="primary" type="submit" disabled={!editor.isEditable}>
            Embed link
          </Button>
        </div>
        {error ? <div className="pl-6 text-[12px] text-[var(--danger)]">{error}</div> : null}
        {!error && !meta ? (
          <div className="pl-6 text-[12px] text-[var(--text-tertiary)]">
            Works with YouTube, Vimeo, Loom, Figma, Google Maps, CodePen and more
          </div>
        ) : null}
      </form>
    );

  const src = embedSource(block.props.url);
  const href = httpUrl(block.props.url);

  return (
    <figure contentEditable={false} className="relative my-1">
      {src && !failed ? (
        <iframe
          src={src}
          title={meta?.name ?? "Embed"}
          height={block.props.height}
          className="w-full rounded-[6px] border border-[var(--border)] bg-[var(--bg-hover)]"
          allow="accelerometer; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
          allowFullScreen
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation allow-forms"
          referrerPolicy="strict-origin-when-cross-origin"
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : href ? (
        <div className="flex items-center gap-2 rounded-[6px] border border-[var(--border)] px-3 py-3 text-[14px] text-[var(--text-secondary)]">
          <ExternalLink size={15} className="shrink-0" />
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="min-w-0 flex-1 truncate hover:underline"
          >
            {href}
          </a>
          {editor.isEditable ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                editor.updateBlock(block, { type: "bookmark", props: { url: href } } as any)
              }
            >
              Create bookmark
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-[6px] border border-[var(--border)] px-3 py-4 text-[14px] text-[var(--text-secondary)]">
          <Link2 size={15} />
          This link cannot be embedded
        </div>
      )}
    </figure>
  );
}

export const Embed = createReactBlockSpec(
  {
    type: "embed",
    propSchema: {
      ...defaultProps,
      url: { default: "" },
      height: { default: 420 },
      provider: { default: "" },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => <EmbedView block={block} editor={editor} />,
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
              const url = httpUrl(draft.trim());
              if (url) editor.updateBlock(block, { props: { url } } as any);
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
          href={httpUrl(block.props.url) ?? undefined}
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
