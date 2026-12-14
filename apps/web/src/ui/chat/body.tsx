"use client";

import {
  type GifRef,
  ICON_COLORS,
  type ImageRef,
  broadcastOf,
  gifHostAllowed,
  isJumbo,
  splitGifs,
  splitImages,
  splitStickers,
} from "@/lib/chat/format";
import { cn } from "@/lib/cn";
import { fileSrc } from "@/lib/upload";
import { renderInline } from "@/ui/ai/markdown";
import { Icon } from "@/ui/icon";
import { Lock, Play } from "@/ui/icons";
import { PageIcon } from "@/ui/page-icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import Link from "next/link";
import { Fragment, type ReactNode, memo, useMemo, useState, useSyncExternalStore } from "react";
import { usePageChip } from "./page-refs";
import { useChat } from "./store";

/**
 * A message body, written the way Discord and Slack people already type: **bold**, *italics*,
 * __underline__, ~~strikethrough~~, `code`, fenced code, > quotes (and >>> for the rest of the
 * message), # headings, -# small print, lists, ||spoilers||, links, plus chips for mentions,
 * pages and room-wide pings, the workspace's own emoji and Easel's icons. GIFs show below the
 * words, as on Discord. Bodies are text written by people, so nothing here is ever HTML: every
 * part is a React text node or an element we make.
 */

/** Pieces the inline pass handles itself, before the shared Markdown pass sees the rest. */
const INLINE_TOKEN =
  /(`[^`\n]+`)|<(@agent:|@page:|@|#|!)([A-Za-z0-9_-]{1,40})>|<:([A-Za-z0-9_+-]{1,32}):([A-Za-z0-9_-]{8,40})>|<icon:([A-Za-z0-9-]{1,48})(?::([a-z]{1,12}))?>|\|\|([^|\n][^|]*?)\|\||__([^_\n]+?)__/g;

export const MessageBody = memo(function MessageBody({
  body,
  me,
  className,
}: {
  body: string;
  me: string;
  className?: string;
}) {
  const { text, gifs, images, sticker } = useMemo(() => {
    const { text: unstuck, sticker } = splitStickers(body);
    const { text: rest, images } = splitImages(unstuck);
    return { ...splitGifs(rest), images, sticker };
  }, [body]);
  const words = !text.trim() ? null : isJumbo(text) ? (
    <div className={cn("easel-chat-jumbo select-text", className)}>
      <Inline text={text.trim()} me={me} />
    </div>
  ) : (
    <div className={cn("easel-chat-body select-text", className)}>{blocks(text, me)}</div>
  );
  // The server already drops GIFs from other hosts; checking again costs nothing.
  const shown = gifs.filter((g) => gifHostAllowed(g.url));
  if (!shown.length && !images.length && !sticker) return words;
  return (
    <>
      {words}
      {sticker ? <ChatSticker fileId={sticker} /> : null}
      {images.length ? (
        <div className={cn("easel-chat-images", images.length > 1 && "is-many")}>
          {images.map((image, i) => (
            <ChatImage key={`${i}:${image.fileId}`} image={image} many={images.length > 1} />
          ))}
        </div>
      ) : null}
      {shown.length ? (
        <div className="easel-chat-gifs">
          {shown.map((gif, i) => (
            <ChatGif key={`${i}:${gif.url}`} gif={gif} />
          ))}
        </div>
      ) : null}
    </>
  );
});

/** A sticker: the workspace's own picture, big and on its own, like Discord's. */
function ChatSticker({ fileId }: { fileId: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <div className="easel-chat-sticker is-gone">Sticker unavailable</div>;
  return (
    <div className="easel-chat-sticker">
      <img
        src={fileSrc(fileId)}
        alt="Sticker"
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => setFailed(true)}
      />
    </div>
  );
}

/**
 * An uploaded image: its space is held from the token's size, shown from a smaller variant
 * once the server has made one, and opened at full size in a new tab.
 */
function ChatImage({ image, many }: { image: ImageRef; many: boolean }) {
  const box = many ? { width: 200, height: 200 } : gifBox(image.width, image.height);
  const [variant, setVariant] = useState<"medium" | null>("medium");
  const [failed, setFailed] = useState(false);
  const style = { width: box.width, aspectRatio: `${box.width} / ${box.height}` };
  if (failed)
    return (
      <div className="easel-chat-image is-gone" style={style}>
        Image unavailable
      </div>
    );
  return (
    <a
      className="easel-chat-image"
      style={style}
      href={fileSrc(image.fileId)}
      target="_blank"
      rel="noreferrer"
      aria-label="Open image"
    >
      <img
        src={fileSrc(image.fileId, variant ?? undefined)}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        width={box.width}
        height={box.height}
        // A fresh upload may not have its variants yet: fall back to the original once.
        onError={() => (variant ? setVariant(null) : setFailed(true))}
      />
    </a>
  );
}

/** Every GIF picture comes through Easel, so GIPHY and Tenor never see who is reading. */
export const gifSrc = (url: string) => `/api/chat/gifs/media?u=${encodeURIComponent(url)}`;

const GIF_MAX_WIDTH = 400;
const GIF_MAX_HEIGHT = 300;

/** The space a GIF takes in a message: its own size, shrunk to fit, never stretched. */
export function gifBox(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, GIF_MAX_WIDTH / width, GIF_MAX_HEIGHT / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const subscribeMotion = (onChange: () => void) => {
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeMotion,
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => false,
  );
}

function ChatGif({ gif }: { gif: GifRef }) {
  const reduced = useReducedMotion();
  const [play, setPlay] = useState(false);
  const box = gifBox(gif.width, gif.height);
  // The box is sized before the picture arrives, so the room's scroll anchoring holds still.
  const style = { width: box.width, aspectRatio: `${box.width} / ${box.height}` };
  // A GIF can't be paused, so under reduced motion it waits behind a button until asked for.
  if (reduced && !play)
    return (
      <button
        type="button"
        className="easel-chat-gif is-held"
        style={style}
        onClick={() => setPlay(true)}
        aria-label="Play GIF"
      >
        <span className="easel-chat-gif-play">
          GIF <Play size={12} />
        </span>
      </button>
    );
  return (
    <div className="easel-chat-gif" style={style}>
      <img
        src={gifSrc(gif.url)}
        alt="GIF"
        loading="lazy"
        decoding="async"
        draggable={false}
        width={box.width}
        height={box.height}
      />
      <span className="easel-chat-gif-badge" aria-hidden>
        GIF
      </span>
    </div>
  );
}

function blocks(body: string, me: string): ReactNode[] {
  const out: ReactNode[] = [];
  const parts = body.split(/```([\w+#.-]*)\n?([\s\S]*?)```/g);
  // split with two groups: [text, lang, code, text, lang, code, …]
  for (let i = 0; i < parts.length; i += 3) {
    const text = parts[i] ?? "";
    if (text) out.push(...prose(text.replace(/^\n+|\n+$/g, ""), me, `t${i}`));
    if (i + 2 < parts.length) {
      out.push(
        <pre key={`c${i}`} className="easel-chat-code">
          <code>{(parts[i + 2] ?? "").replace(/\n$/, "")}</code>
        </pre>,
      );
    }
  }
  return out;
}

type Line =
  | { kind: "p" | "quote" | "small"; text: string }
  | { kind: "h"; level: 1 | 2 | 3; text: string }
  | { kind: "li"; ordered: boolean; start: number; depth: number; text: string };

function classify(line: string): Line {
  const heading = /^(#{1,3})\s+(.+)$/.exec(line);
  if (heading) return { kind: "h", level: heading[1]!.length as 1 | 2 | 3, text: heading[2]! };
  const small = /^-#\s+(.+)$/.exec(line);
  if (small) return { kind: "small", text: small[1]! };
  const quote = /^>\s?(.*)$/.exec(line);
  if (quote) return { kind: "quote", text: quote[1] ?? "" };
  const item = /^(\s*)(?:([-*•])|(\d{1,3})[.)])\s+(.*)$/.exec(line);
  if (item)
    return {
      kind: "li",
      ordered: !!item[3],
      start: Number(item[3] ?? 1),
      depth: Math.min(3, Math.floor((item[1]?.length ?? 0) / 2)),
      text: item[4] ?? "",
    };
  return { kind: "p", text: line };
}

function prose(text: string, me: string, key: string): ReactNode[] {
  if (!text) return [];
  // `>>>` quotes everything after it, as on Discord.
  const rest = /(^|\n)>>>\s?([\s\S]*)$/.exec(text);
  const before = rest ? text.slice(0, rest.index) : text;
  const out: ReactNode[] = [];
  let run: Line[] = [];
  let n = 0;
  const flush = () => {
    if (!run.length) return;
    const first = run[0]!;
    const k = `${key}${n++}`;
    const joined = run.map((l) => l.text).join("\n");
    if (first.kind === "p")
      out.push(
        <p key={k} className="easel-chat-p">
          <Inline text={joined} me={me} />
        </p>,
      );
    else if (first.kind === "quote")
      out.push(
        <blockquote key={k} className="easel-chat-quote">
          <Inline text={joined} me={me} />
        </blockquote>,
      );
    else if (first.kind === "small")
      out.push(
        <p key={k} className="easel-chat-small">
          <Inline text={joined} me={me} />
        </p>,
      );
    else if (first.kind === "h") {
      const Tag = (["h3", "h4", "h5"] as const)[first.level - 1]!;
      out.push(
        <Tag key={k} className={`easel-chat-h easel-chat-h${first.level}`}>
          <Inline text={first.text} me={me} />
        </Tag>,
      );
    } else {
      const items = run as Extract<Line, { kind: "li" }>[];
      const head = items[0]!;
      const List = head.ordered ? "ol" : "ul";
      out.push(
        <List
          key={k}
          className="easel-chat-list"
          start={head.ordered && head.start !== 1 ? head.start : undefined}
        >
          {items.map((item, i) => (
            <li key={i} style={item.depth ? { marginLeft: item.depth * 18 } : undefined}>
              <Inline text={item.text} me={me} />
            </li>
          ))}
        </List>,
      );
    }
    run = [];
  };
  for (const raw of before.split("\n")) {
    const line = classify(raw);
    const last = run[run.length - 1];
    const joins =
      last &&
      last.kind === line.kind &&
      line.kind !== "h" &&
      (line.kind !== "li" || (last as Extract<Line, { kind: "li" }>).ordered === line.ordered);
    if (!joins) flush();
    run.push(line);
  }
  flush();
  if (rest)
    out.push(
      <blockquote key={`${key}rest`} className="easel-chat-quote">
        <Inline text={rest[2] ?? ""} me={me} />
      </blockquote>,
    );
  return out;
}

function Inline({ text, me }: { text: string; me: string }) {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  let plain = "";
  const flushPlain = () => {
    if (plain) out.push(...renderInline(plain, {}, `s${n++}`));
    plain = "";
  };
  for (const match of text.matchAll(INLINE_TOKEN)) {
    const index = match.index ?? 0;
    plain += text.slice(last, index);
    last = index + match[0].length;
    const [whole, code, kind, id, emojiName, emojiFile, icon, iconColor, spoiler, underline] =
      match;
    if (code) {
      // Code keeps everything literal: the Markdown pass draws it.
      plain += whole;
      continue;
    }
    flushPlain();
    const key = `t${n++}`;
    if (kind) out.push(<Mention key={key} kind={kind} id={id!} me={me} />);
    else if (emojiFile) out.push(<BodyEmoji key={key} name={emojiName!} fileId={emojiFile} />);
    else if (icon) out.push(<InlineIcon key={key} name={icon} color={iconColor} />);
    else if (spoiler !== undefined)
      out.push(
        <Spoiler key={key}>
          <Inline text={spoiler} me={me} />
        </Spoiler>,
      );
    else if (underline !== undefined)
      out.push(
        <u key={key}>
          <Inline text={underline} me={me} />
        </u>,
      );
  }
  plain += text.slice(last);
  flushPlain();
  return (
    <>
      {out.map((node, i) =>
        typeof node === "string" ? <Fragment key={`f${i}`}>{node}</Fragment> : node,
      )}
    </>
  );
}

export function CustomEmoji({ name, fileId }: { name: string; fileId: string }) {
  return (
    <img
      src={`/api/files/${fileId}?v=thumb`}
      alt={`:${name}:`}
      title={`:${name}:`}
      draggable={false}
      className="easel-chat-emoji"
    />
  );
}

/** One of the workspace's own emoji in a message: click it to see what it's called, as on Discord. */
function BodyEmoji({ name, fileId }: { name: string; fileId: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <span
          role="button"
          tabIndex={0}
          className="easel-chat-emoji-hit"
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.currentTarget.click();
            }
          }}
        >
          <CustomEmoji name={name} fileId={fileId} />
        </span>
      </PopoverTrigger>
      <PopoverContent side="top" align="center" className="easel-chat-emoji-card">
        <img src={`/api/files/${fileId}?v=thumb`} alt="" draggable={false} />
        <div className="min-w-0">
          <div className="truncate font-mono text-[13px] font-medium">:{name}:</div>
          <div className="text-[12px] text-[var(--text-secondary)]">
            A custom emoji in this workspace
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** A reaction or a message's emoji: Unicode as text, or one of the workspace's own. */
export function EmojiGlyph({ emoji }: { emoji: string }) {
  const custom = /^<:([A-Za-z0-9_+-]{1,32}):([A-Za-z0-9_-]{8,40})>$/.exec(emoji);
  return custom ? <CustomEmoji name={custom[1]!} fileId={custom[2]!} /> : <>{emoji}</>;
}

/** A readable name for an emoji, for "reacted with …" labels. */
export const emojiLabel = (emoji: string) =>
  emoji.replace(/^<:([A-Za-z0-9_+-]{1,32}):[A-Za-z0-9_-]+>$/, ":$1:");

function InlineIcon({ name, color }: { name: string; color?: string }) {
  const tone = color && (ICON_COLORS as readonly string[]).includes(color) ? color : null;
  return (
    <span className="easel-chat-icon" aria-label={name.replace(/-/g, " ")} role="img">
      <Icon
        name={name}
        size={16}
        style={tone ? { color: `var(--color-text-${tone})` } : undefined}
      />
    </span>
  );
}

function Spoiler({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(false);
  return (
    <span
      className={cn("easel-chat-spoiler", shown && "is-shown")}
      onClick={(e) => {
        if (shown) return;
        e.preventDefault();
        e.stopPropagation();
        setShown(true);
      }}
      onKeyDown={(e) => {
        if (!shown && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          setShown(true);
        }
      }}
      role={shown ? undefined : "button"}
      tabIndex={shown ? undefined : 0}
      aria-label={shown ? undefined : "Spoiler, select to reveal"}
    >
      <span aria-hidden={!shown}>{children}</span>
    </span>
  );
}

function PageMention({ id }: { id: string }) {
  const page = usePageChip(id);
  if (!page) return <span className="easel-chat-mention is-page is-loading">Page</span>;
  if (page.noAccess)
    return (
      <span className="easel-chat-mention is-page is-muted" title="You can’t open this page">
        <Lock size={12} />
        Private page
      </span>
    );
  return (
    <Link
      href={`/${page.id}`}
      className={cn("easel-chat-mention is-page", page.archived && "is-archived")}
      title={page.archived ? `${page.title} (in Trash)` : page.title}
    >
      <PageIcon icon={page.icon} size={14} />
      <span className="truncate">{page.title || "Untitled"}</span>
    </Link>
  );
}

export function Mention({ kind, id, me }: { kind: string; id: string; me: string }) {
  const chat = useChat();
  if (kind === "@page:") return <PageMention id={id} />;
  if (kind === "!") {
    const wide = broadcastOf(id);
    if (!wide) return <>{`<!${id}>`}</>;
    return <span className="easel-chat-mention is-broadcast is-me">@{wide}</span>;
  }
  if (kind === "#") {
    const room = chat.room(id);
    return room ? (
      <Link href={chat.href(id)} className="easel-chat-mention">
        #{room.name}
      </Link>
    ) : (
      <span className="easel-chat-mention is-muted">#private-channel</span>
    );
  }
  if (kind === "@agent:") {
    const agent = chat.agents[id];
    return (
      <span className="easel-chat-mention is-agent">
        @{agent?.name ?? (id === "easel" ? "Easel Agent" : "agent")}
      </span>
    );
  }
  const person = chat.people[id];
  return (
    <span className={cn("easel-chat-mention", id === me && "is-me")}>
      @{person?.name ?? "someone"}
    </span>
  );
}
