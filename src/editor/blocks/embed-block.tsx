"use client";

import { apiGet } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowUpRight,
  Bookmark,
  Copy,
  ExternalLink,
  Globe,
  Link2,
  MessageSquareText,
  MoreHorizontal,
  Pencil,
  ShieldAlert,
} from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Popover, PopoverAnchor, PopoverContent } from "@/ui/popover";
import { useToast } from "@/ui/toast";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { type ReactNode, useEffect, useState } from "react";
import { highlightHtml } from "../code-highlight";
import {
  EMBED_ALLOW,
  EMBED_PROVIDERS,
  EMBED_SANDBOX,
  type EmbedProvider,
  canEmbed,
  embedHeight,
  embedSource,
  gistId,
  linkHost,
  matchesProvider,
  providerName,
  providerOf,
} from "../embed-url";
import {
  BarButton,
  BarDivider,
  BlockBar,
  CaptionField,
  Favicon,
  startDrag,
  useBlockWidth,
} from "./block-chrome";
import { clearFreshBlock, isFreshBlock, useEaselEditorContext } from "./editor-context";

const MIN_HEIGHT = 80;
const MAX_HEIGHT = 2000;
const MIN_WIDTH = 160;

export const clampEmbedHeight = (value: number) =>
  Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, value)));

const frameChecks = new Map<string, Promise<boolean | null>>();

function checkFrameable(url: string): Promise<boolean | null> {
  let pending = frameChecks.get(url);
  if (!pending) {
    pending = apiGet<{ frameable: boolean | null }>(
      `/api/embed/check?url=${encodeURIComponent(url)}`,
    )
      .then((r) => r.frameable)
      .catch(() => null);
    frameChecks.set(url, pending);
  }
  return pending;
}

function LinkForm({
  initial,
  provider,
  onSubmit,
}: {
  initial: string;
  provider: string;
  onSubmit: (url: string) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState("");
  const name = provider ? providerName(provider) : "";
  const spec = provider ? EMBED_PROVIDERS[provider as EmbedProvider] : undefined;
  return (
    <form
      className="flex flex-col gap-2 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        const value = draft.trim();
        if (!value) return;
        const url = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
        if (!canEmbed(url, location.origin))
          return setError(
            url.startsWith(location.origin)
              ? "Pages from this workspace can’t be embedded. Use Link to page instead."
              : "That isn’t a valid link. Paste a full address that starts with https://",
          );
        if (spec && !matchesProvider(url, provider))
          return setError(`That doesn’t look like a ${name} link`);
        onSubmit(url);
      }}
    >
      <Input
        autoFocus
        aria-label="Link"
        aria-invalid={!!error || undefined}
        value={draft}
        placeholder={name && provider !== "widget" ? `Paste a ${name} link…` : "Paste in https://…"}
        onChange={(e) => {
          setDraft(e.target.value);
          setError("");
        }}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <Button type="submit" variant="primary" size="sm" disabled={!draft.trim()}>
        Embed link
      </Button>
      <div className="text-center text-[12px] leading-[16px] text-[var(--text-tertiary)] [text-wrap:pretty]">
        {error ? (
          <span role="alert" className="text-[var(--danger)]">
            {error}
          </span>
        ) : spec ? (
          spec.hint
        ) : (
          "Works with any site that allows embedding, including Google Drive, Figma, Miro, Loom and YouTube"
        )}
      </div>
    </form>
  );
}

function EmbedPlaceholder({ block, editor }: { block: any; editor: any }) {
  const provider = block.props.provider as string;
  const [open, setOpen] = useState(() => editor.isEditable && isFreshBlock(block.id));
  useEffect(() => () => clearFreshBlock(block.id), [block.id]);
  if (!editor.isEditable) return <div className="h-1" />;
  const label =
    provider === "widget"
      ? "Embed a widget"
      : provider
        ? `Embed ${providerName(provider)}`
        : "Embed anything";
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
          <Globe size={16} className="shrink-0 text-[var(--text-tertiary)]" />
          {label}
        </button>
      </PopoverAnchor>
      <PopoverContent className="w-[460px] p-0" onCloseAutoFocus={(e) => e.preventDefault()}>
        <LinkForm
          initial=""
          provider={provider}
          onSubmit={(url) => {
            const detected = providerOf(url);
            const next = detected ?? (provider === "widget" ? "widget" : "");
            setOpen(false);
            editor.updateBlock(block, {
              props: { url, provider: next, height: embedHeight(url, next) },
            } as any);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function EmbedNotice({
  url,
  icon,
  title,
  detail,
  actions,
}: {
  url: string;
  icon: ReactNode;
  title: string;
  detail: string;
  actions?: ReactNode;
}) {
  return (
    <div className="easel-embed-notice" contentEditable={false}>
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--bg-hover)] text-[var(--text-secondary)]">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-medium text-[var(--text-primary)]">{title}</div>
        <div className="truncate text-[12px] text-[var(--text-secondary)]">{detail}</div>
      </div>
      {actions}
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="easel-hover inline-flex h-7 shrink-0 items-center gap-1 rounded-[8px] px-2 text-[14px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)]"
      >
        Open
        <ArrowUpRight size={14} />
      </a>
    </div>
  );
}

type GistFile = { filename: string; language: string | null; content: string; html?: string };
const gists = new Map<string, Promise<{ files: GistFile[]; url: string } | null>>();

function loadGist(id: string) {
  let pending = gists.get(id);
  if (!pending) {
    const bare = id.split("/").pop()!;
    pending = fetch(`https://api.github.com/gists/${bare}`, {
      headers: { accept: "application/vnd.github+json" },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then(async (data: any) => {
        if (!data?.files) return null;
        const files = await Promise.all(
          Object.values(data.files as Record<string, GistFile>).map(async (file) => ({
            ...file,
            html:
              (await highlightHtml(
                file.content ?? "",
                (file.language ?? file.filename.split(".").pop() ?? "").toLowerCase(),
              )) ?? undefined,
          })),
        );
        return { files, url: String(data.html_url ?? `https://gist.github.com/${id}`) };
      })
      .catch(() => null);
    gists.set(id, pending);
  }
  return pending;
}

function GistEmbed({ url, height }: { url: string; height: number }) {
  const id = gistId(url);
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "ready"; files: GistFile[]; url: string }
    | { status: "error" }
  >({ status: "loading" });
  useEffect(() => {
    if (!id) return setState({ status: "error" });
    let cancelled = false;
    setState({ status: "loading" });
    void loadGist(id).then((gist) => {
      if (!cancelled) setState(gist ? { status: "ready", ...gist } : { status: "error" });
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (state.status === "error")
    return (
      <EmbedNotice
        url={url}
        icon={<Link2 size={16} />}
        title="Couldn’t load this gist"
        detail="GitHub didn’t return it. It may be private, deleted or rate limited."
      />
    );
  return (
    <div className="easel-gist easel-scroll" style={{ maxHeight: height }} contentEditable={false}>
      {state.status === "loading" ? (
        <div className="easel-embed-loading" />
      ) : (
        state.files.map((file) => (
          <div key={file.filename} className="easel-gist-file">
            <div className="easel-gist-head">
              <span className="truncate font-medium">{file.filename}</span>
              <a href={state.url} target="_blank" rel="noopener noreferrer">
                View on GitHub
              </a>
            </div>
            {file.html ? (
              <div className="easel-gist-code" dangerouslySetInnerHTML={{ __html: file.html }} />
            ) : (
              <pre className="easel-gist-code">
                <code>{file.content}</code>
              </pre>
            )}
          </div>
        ))
      )}
    </div>
  );
}

function EmbedFrame({
  src,
  title,
  height,
  onLoad,
}: {
  src: string;
  title: string;
  height: number;
  onLoad: () => void;
}) {
  return (
    <iframe
      key={src}
      src={src}
      title={title}
      height={height}
      className="easel-embed-iframe"
      allow={EMBED_ALLOW}
      sandbox={EMBED_SANDBOX}
      referrerPolicy="strict-origin-when-cross-origin"
      loading="lazy"
      onLoad={onLoad}
    />
  );
}

function EmbedView({ block, editor }: { block: any; editor: any }) {
  const { url, provider, caption, textAlignment } = block.props as {
    url: string;
    provider: string;
    caption: string;
    textAlignment: string;
  };
  const height = clampEmbedHeight(Number(block.props.height) || 420);
  const savedWidth = Number(block.props.previewWidth) || 0;
  const editable = editor.isEditable;
  const { userId } = useEaselEditorContext();
  const [boxRef, available] = useBlockWidth();
  const [loaded, setLoaded] = useState(false);
  const [frameable, setFrameable] = useState<boolean | null>(null);
  const [live, setLive] = useState<{ width: number; height: number } | null>(null);
  const [captioning, setCaptioning] = useState(false);
  const [editing, setEditing] = useState(false);
  const { toast } = useToast();

  const detected = (provider || providerOf(url) || "") as string;
  const native = detected === "gist";
  const sameOrigin = (() => {
    try {
      return new URL(url).origin === location.origin;
    } catch {
      return false;
    }
  })();
  const src = native || sameOrigin ? null : embedSource(url);
  const name = providerName(detected);
  const host = linkHost(url);

  useEffect(() => {
    setLoaded(false);
    setFrameable(null);
    if (!src || !userId || (detected && detected !== "widget")) return;
    let cancelled = false;
    void checkFrameable(url).then((result) => {
      if (!cancelled) setFrameable(result);
    });
    return () => {
      cancelled = true;
    };
  }, [src, url, detected, userId]);

  const update = (props: Record<string, unknown>) => editor.updateBlock(block, { props } as any);

  const width = live?.width ?? (savedWidth ? Math.min(savedWidth, available || savedWidth) : 0);
  const shownHeight = live?.height ?? height;
  const align = textAlignment === "center" || textAlignment === "right" ? textAlignment : "left";

  const resizeWidth = (side: "left" | "right") => (event: React.PointerEvent) => {
    const start = width || available;
    const factor = align === "center" ? 2 : 1;
    const compute = (dx: number) =>
      Math.round(
        Math.min(available, Math.max(MIN_WIDTH, start + (side === "right" ? dx : -dx) * factor)),
      );
    startDrag(
      event,
      (dx) => setLive({ width: compute(dx), height: shownHeight }),
      (dx) => {
        const next = compute(dx);
        setLive(null);
        update({ previewWidth: next >= available - 2 ? undefined : next });
      },
    );
  };

  const resizeHeight = (event: React.PointerEvent) => {
    const start = shownHeight;
    startDrag(
      event,
      (_dx, dy) => setLive({ width, height: clampEmbedHeight(start + dy) }),
      (_dx, dy) => {
        setLive(null);
        update({ height: clampEmbedHeight(start + dy) });
      },
    );
  };

  if (!url) return <EmbedPlaceholder block={block} editor={editor} />;

  let body: ReactNode;
  if (native) body = <GistEmbed url={url} height={shownHeight} />;
  else if (!src)
    body = (
      <EmbedNotice
        url={url}
        icon={<Link2 size={16} />}
        title="This link can’t be embedded"
        detail={sameOrigin ? "Pages from this workspace can be linked or mentioned instead" : url}
      />
    );
  else if (frameable === false)
    body = (
      <EmbedNotice
        url={url}
        icon={<ShieldAlert size={16} />}
        title={`${host} doesn’t allow embedding`}
        detail="The site blocks being shown inside other pages. Open it, or keep it as a bookmark."
        actions={
          editable ? (
            <Button
              size="sm"
              variant="outline"
              className="shrink-0"
              onClick={() => editor.updateBlock(block, { type: "bookmark", props: { url } } as any)}
            >
              <Bookmark size={14} />
              Bookmark
            </Button>
          ) : null
        }
      />
    );
  else
    body = (
      <>
        <EmbedFrame
          src={src}
          title={`${name === "Embed" ? host : name} embed`}
          height={shownHeight}
          onLoad={() => setLoaded(true)}
        />
        {!loaded ? (
          <div className="easel-embed-loading" aria-hidden>
            <Favicon url={url} size={20} />
            <span>{host}</span>
          </div>
        ) : null}
      </>
    );

  const framed = !!src && frameable !== false;

  return (
    <figure ref={boxRef} className="easel-embed" data-align={align} contentEditable={false}>
      <Popover open={editing} onOpenChange={setEditing}>
        <PopoverAnchor asChild>
          <div
            className="easel-embed-box"
            data-framed={framed || undefined}
            data-resizing={live ? true : undefined}
            style={{
              width: width ? `${width}px` : "100%",
              height: framed ? shownHeight : undefined,
            }}
          >
            {body}
            {live ? <div className="easel-embed-shield" /> : null}
            <BlockBar className="easel-embed-bar" pinned={editing}>
              {editable && framed ? (
                <>
                  <BarButton
                    label="Align left"
                    active={align === "left"}
                    onClick={() => update({ textAlignment: "left" })}
                  >
                    <AlignLeft size={14} />
                  </BarButton>
                  <BarButton
                    label="Align center"
                    active={align === "center"}
                    onClick={() => update({ textAlignment: "center" })}
                  >
                    <AlignCenter size={14} />
                  </BarButton>
                  <BarButton
                    label="Align right"
                    active={align === "right"}
                    onClick={() => update({ textAlignment: "right" })}
                  >
                    <AlignRight size={14} />
                  </BarButton>
                  <BarDivider />
                </>
              ) : null}
              {editable ? (
                <BarButton
                  label={caption ? "Edit caption" : "Add caption"}
                  active={!!caption || captioning}
                  onClick={() => setCaptioning(true)}
                >
                  <MessageSquareText size={14} />
                </BarButton>
              ) : null}
              <BarButton
                label="View original"
                onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
              >
                <ExternalLink size={14} />
              </BarButton>
              {editable ? (
                <Menu modal={false}>
                  <MenuTrigger asChild>
                    <BarButton label="More options">
                      <MoreHorizontal size={14} />
                    </BarButton>
                  </MenuTrigger>
                  <MenuContent align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
                    <MenuItem icon={<Pencil size={15} />} onSelect={() => setEditing(true)}>
                      Replace link
                    </MenuItem>
                    <MenuItem
                      icon={<Copy size={15} />}
                      onSelect={() =>
                        void navigator.clipboard
                          .writeText(url)
                          .then(() => toast("Link copied"))
                          .catch(() => toast("Couldn’t copy the link", { tone: "error" }))
                      }
                    >
                      Copy link
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem
                      icon={<Bookmark size={15} />}
                      onSelect={() =>
                        editor.updateBlock(block, { type: "bookmark", props: { url } } as any)
                      }
                    >
                      Turn into bookmark
                    </MenuItem>
                  </MenuContent>
                </Menu>
              ) : null}
            </BlockBar>
            {editable && framed ? (
              <>
                <div
                  className="easel-resize-x"
                  data-side="left"
                  role="separator"
                  aria-label="Resize width"
                  onPointerDown={resizeWidth("left")}
                />
                <div
                  className="easel-resize-x"
                  data-side="right"
                  role="separator"
                  aria-label="Resize width"
                  onPointerDown={resizeWidth("right")}
                />
                <div
                  className="easel-resize-y"
                  role="separator"
                  aria-label="Resize height"
                  onPointerDown={resizeHeight}
                />
              </>
            ) : null}
          </div>
        </PopoverAnchor>
        <PopoverContent className="w-[460px] p-0" onCloseAutoFocus={(e) => e.preventDefault()}>
          <LinkForm
            initial={url}
            provider=""
            onSubmit={(next) => {
              const detectedNext = providerOf(next) ?? (provider === "widget" ? "widget" : "");
              setEditing(false);
              update({
                url: next,
                provider: detectedNext,
                height: embedHeight(next, detectedNext),
              });
            }}
          />
        </PopoverContent>
      </Popover>
      {caption || captioning ? (
        <CaptionField
          value={caption}
          editable={editable}
          autoFocus={captioning}
          onCommit={(next) => update({ caption: next })}
          onDone={() => setCaptioning(false)}
        />
      ) : null}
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
      caption: { default: "" },
      previewWidth: { default: undefined, type: "number" },
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => <EmbedView block={block} editor={editor} />,
    toExternalHTML: ({ block }) =>
      block.props.url ? (
        <p>
          <a href={block.props.url}>{block.props.caption || block.props.url}</a>
        </p>
      ) : (
        <p />
      ),
  },
);
