"use client";

import { MENTION_TOKEN } from "@/lib/chat/format";
import { cn } from "@/lib/cn";
import { renderInline } from "@/ui/ai/markdown";
import Link from "next/link";
import { Fragment, type ReactNode, memo } from "react";
import { useChat } from "./store";

/**
 * A message body: light Markdown (bold, italics, strikethrough, `code`, fenced code, quotes,
 * links) and mention chips. Bodies are text written by people, so nothing here is ever HTML:
 * every part is a React text node or an element we make.
 */

const EMOJI_ONLY =
  /^(?:\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic}|\p{Emoji_Modifier})*\s*){1,4}$/u;

export const MessageBody = memo(function MessageBody({
  body,
  me,
  className,
}: {
  body: string;
  me: string;
  className?: string;
}) {
  const jumbo = body.length <= 40 && EMOJI_ONLY.test(body.trim());
  if (jumbo)
    return <div className={cn("easel-chat-jumbo select-text", className)}>{body.trim()}</div>;
  return <div className={cn("easel-chat-body select-text", className)}>{blocks(body, me)}</div>;
});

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

function prose(text: string, me: string, key: string): ReactNode[] {
  if (!text) return [];
  const out: ReactNode[] = [];
  const lines = text.split("\n");
  let quote: string[] = [];
  let plain: string[] = [];
  const flushPlain = (k: string) => {
    if (!plain.length) return;
    out.push(
      <p key={`${key}p${k}`} className="easel-chat-p">
        <Inline text={plain.join("\n")} me={me} />
      </p>,
    );
    plain = [];
  };
  const flushQuote = (k: string) => {
    if (!quote.length) return;
    out.push(
      <blockquote key={`${key}q${k}`} className="easel-chat-quote">
        <Inline text={quote.join("\n")} me={me} />
      </blockquote>,
    );
    quote = [];
  };
  lines.forEach((line, index) => {
    const q = /^>\s?(.*)$/.exec(line);
    if (q) {
      flushPlain(String(index));
      quote.push(q[1] ?? "");
    } else {
      flushQuote(String(index));
      plain.push(line);
    }
  });
  flushPlain("end");
  flushQuote("end");
  return out;
}

function Inline({ text, me }: { text: string; me: string }) {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const match of text.matchAll(MENTION_TOKEN)) {
    const index = match.index ?? 0;
    if (index > last) out.push(...renderInline(text.slice(last, index), {}, `s${n++}`));
    out.push(<Mention key={`m${n++}`} kind={match[1]!} id={match[2]!} me={me} />);
    last = index + match[0].length;
  }
  if (last < text.length) out.push(...renderInline(text.slice(last), {}, `s${n++}`));
  return (
    <>
      {out.map((node, i) =>
        typeof node === "string" ? <Fragment key={`f${i}`}>{node}</Fragment> : node,
      )}
    </>
  );
}

export function Mention({ kind, id, me }: { kind: string; id: string; me: string }) {
  const chat = useChat();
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
