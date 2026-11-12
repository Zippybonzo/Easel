"use client";

import { apiGet } from "@/lib/fetcher";
import { httpUrl } from "@/lib/urls";
import { Button } from "@/ui/button";
import { Bookmark as BookmarkIcon, Globe, Loader2 } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { Popover, PopoverAnchor, PopoverContent } from "@/ui/popover";
import { Skeleton } from "@/ui/skeleton";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { useEffect, useState } from "react";
import { clearFreshBlock, isFreshBlock } from "./editor-context";

export { Embed } from "./embed-block";

function BookmarkPlaceholder({ block, editor }: { block: any; editor: any }) {
  const [open, setOpen] = useState(() => editor.isEditable && isFreshBlock(block.id));
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  useEffect(() => () => clearFreshBlock(block.id), [block.id]);
  if (!editor.isEditable) return <div className="h-1" />;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <button
          type="button"
          contentEditable={false}
          className="easel-block-placeholder"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOpen(true)}
        >
          <BookmarkIcon size={16} className="shrink-0 text-[var(--text-tertiary)]" />
          Add a web bookmark
        </button>
      </PopoverAnchor>
      <PopoverContent className="w-[460px] p-0" onCloseAutoFocus={(e) => e.preventDefault()}>
        <form
          className="flex flex-col gap-2 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            const value = draft.trim();
            const url = httpUrl(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`);
            if (!url)
              return setError(
                "That isn’t a valid link. Paste a full address that starts with https://",
              );
            setOpen(false);
            editor.updateBlock(block, { props: { url } } as any);
          }}
        >
          <Input
            autoFocus
            aria-label="Link"
            aria-invalid={!!error || undefined}
            placeholder="Paste in https://…"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setError("");
            }}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <Button size="sm" variant="primary" type="submit" disabled={!draft.trim()}>
            Create bookmark
          </Button>
          <div className="text-center text-[12px] leading-[16px] text-[var(--text-tertiary)] [text-wrap:pretty]">
            {error ? (
              <span role="alert" className="text-[var(--danger)]">
                {error}
              </span>
            ) : (
              "Create a visual bookmark from a link"
            )}
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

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
      const [loading, setLoading] = useState(false);
      const [faviconFailed, setFaviconFailed] = useState(false);

      useEffect(() => {
        if (!block.props.url || block.props.title || !editor.isEditable) return;
        setLoading(true);
        apiGet<{ title: string; description: string; imageUrl: string; favicon: string }>(
          `/api/bookmark?url=${encodeURIComponent(block.props.url)}`,
        )
          .then((meta) => editor.updateBlock(block, { props: meta } as any))
          .catch(() => {})
          .finally(() => setLoading(false));
      }, [block.props.url, block.props.title]);

      if (!block.props.url) return <BookmarkPlaceholder block={block} editor={editor} />;

      return (
        <a
          contentEditable={false}
          href={httpUrl(block.props.url) ?? undefined}
          target="_blank"
          rel="noopener noreferrer"
          className="easel-bookmark"
          aria-busy={loading || undefined}
        >
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-1 px-4 py-3">
            {loading ? (
              <div className="flex h-5 items-center">
                <Skeleton className="h-3 w-[45%]" />
              </div>
            ) : (
              <div className="truncate text-[14px] leading-[20px] text-[var(--text-primary)]">
                {block.props.title || block.props.url}
              </div>
            )}
            {block.props.description ? (
              <div className="line-clamp-2 text-[12px] leading-[16px] text-[var(--text-secondary)]">
                {block.props.description}
              </div>
            ) : null}
            <div className="mt-1 flex items-center gap-1.5 text-[12px] text-[var(--text-primary)]">
              {block.props.favicon && !faviconFailed ? (
                <img
                  src={block.props.favicon}
                  alt=""
                  className="h-4 w-4 shrink-0 rounded-[3px]"
                  onError={() => setFaviconFailed(true)}
                />
              ) : (
                <Globe size={14} className="shrink-0 text-[var(--text-tertiary)]" />
              )}
              <span className="min-w-0 truncate">{block.props.url}</span>
            </div>
          </div>
          {block.props.imageUrl ? (
            <div className="easel-bookmark-image">
              <img src={block.props.imageUrl} alt="" />
            </div>
          ) : null}
          {loading ? (
            <span className="flex w-10 items-center justify-center">
              <Loader2 size={14} className="easel-spin text-[var(--text-tertiary)]" />
            </span>
          ) : null}
        </a>
      );
    },
  },
);
