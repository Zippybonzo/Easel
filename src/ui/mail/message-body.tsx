"use client";

import { apiPatch } from "@/lib/fetcher";
import { mailBootstrapSnapshot } from "./unread";

import { cn } from "@/lib/cn";
import type { MessageDTO } from "@/lib/mail/types";
import { Button } from "@/ui/button";
import { Eye } from "@/ui/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { prepareEmailHtml, textToHtml } from "./sanitize";

const FRAME_CSS = `
html,body{margin:0;padding:0}
body{font:14px/1.55 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:#37352f;overflow-wrap:anywhere;word-wrap:break-word}
img{max-width:100%;height:auto}
table{max-width:100%}
pre{white-space:pre-wrap}
a{color:#2383e2}
blockquote{margin:8px 0;padding-left:12px;border-left:3px solid #e3e2e0;color:#6b6b6b}
.easel-quote{display:none}
body.show-quotes .easel-quote{display:block}
img[data-blocked-src]{display:inline-block;min-width:24px;min-height:24px;background:#f1f1ef;border-radius:4px}
`;

/**
 * Dark mode for any email, as mail apps do it: the whole message is inverted and hue-rotated
 * (so its own colours turn dark but keep their hues), and pictures are turned back so photos and
 * logos look as sent. The page behind is #e6e6e6, which lands on the app's dark grey (#191919).
 */
const DARK_CSS = `
html{background:#e6e6e6;filter:invert(1) hue-rotate(180deg)}
img,video,picture,svg,canvas,iframe,[style*="background-image"],[background]{filter:invert(1) hue-rotate(180deg)}
img[data-blocked-src]{filter:none}
`;

/**
 * One message's body. The sender's HTML is sanitised (sanitize.ts) and shown in an iframe that
 * has no scripts, no forms and a CSP of its own, sized to its content so it reads like part of
 * the page. Remote images wait for a click; trimmed quoted replies wait for another.
 */
export function MessageBody({ message, dark }: { message: MessageDTO; dark: boolean }) {
  const [allowImages, setAllowImages] = useState(
    () => !!mailBootstrapSnapshot()?.prefs?.loadImages,
  );
  const [showQuotes, setShowQuotes] = useState(false);
  const [height, setHeight] = useState(60);
  const frame = useRef<HTMLIFrameElement>(null);

  const prepared = useMemo(() => {
    const cids: Record<string, string> = {};
    for (const a of message.attachments)
      if (a.contentId)
        cids[a.contentId.replace(/^<|>$/g, "")] = `/api/mail/attachments/${message.id}/${a.index}`;
    const source = message.html ?? textToHtml(message.text ?? message.snippet ?? "");
    return prepareEmailHtml(source, { allowImages, cids });
  }, [message, allowImages]);

  const doc = useMemo(
    () =>
      `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: 'self'${
        allowImages ? " https: http:" : ""
      }; style-src 'unsafe-inline'; font-src data:"><base target="_blank"><style>${FRAME_CSS}${dark ? DARK_CSS : ""}</style></head><body>${prepared.html}</body></html>`,
    [prepared.html, allowImages, dark],
  );

  useEffect(() => {
    const body = frame.current?.contentDocument?.body;
    body?.classList.toggle("show-quotes", showQuotes);
  }, [showQuotes]);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    let observer: ResizeObserver | null = null;
    const measure = () => {
      const d = el.contentDocument;
      if (!d) return;
      d.body.classList.toggle("show-quotes", showQuotes);
      setHeight(Math.max(40, Math.ceil(d.documentElement.scrollHeight)));
    };
    const attach = () => {
      measure();
      observer?.disconnect();
      const body = el.contentDocument?.body;
      if (body) {
        observer = new ResizeObserver(measure);
        observer.observe(body);
      }
    };
    el.addEventListener("load", attach);
    attach();
    return () => {
      el.removeEventListener("load", attach);
      observer?.disconnect();
    };
  }, [doc]);

  return (
    <div>
      {prepared.blockedImages > 0 && !allowImages ? (
        <div className="mb-2 flex items-center gap-2 rounded-[6px] bg-[var(--bg-secondary)] px-3 py-1.5 text-[13px] text-[var(--text-secondary)]">
          <Eye size={14} className="shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            Images are hidden so the sender can’t tell you’ve read this.
          </span>
          <Button size="xs" variant="outline" onClick={() => setAllowImages(true)}>
            Load images
          </Button>
          <Button
            size="xs"
            variant="subtle"
            onClick={() => {
              setAllowImages(true);
              void apiPatch("/api/mail/prefs", { loadImages: true }).then(() =>
                window.dispatchEvent(new CustomEvent("easel:mail-changed")),
              );
            }}
          >
            Always load
          </Button>
        </div>
      ) : null}
      <div>
        <iframe
          ref={frame}
          title={`Message from ${message.from.name ?? message.from.address}`}
          sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          srcDoc={doc}
          className="block w-full border-0"
          style={{ height, colorScheme: "light" }}
          referrerPolicy="no-referrer"
        />
      </div>
      {prepared.hasQuote ? (
        <button
          type="button"
          onClick={() => setShowQuotes((v) => !v)}
          aria-label={showQuotes ? "Hide quoted text" : "Show quoted text"}
          className="mt-1 inline-flex h-5 items-center rounded-[4px] bg-[var(--bg-hover)] px-1.5 text-[12px] leading-none tracking-widest text-[var(--text-secondary)] hover:bg-[var(--bg-active)]"
        >
          •••
        </button>
      ) : null}
    </div>
  );
}
