import { formatRecipient } from "@/lib/mail/addresses";
import type { Recipient } from "@/lib/mail/types";

/** Builds the RFC 822 message Gmail's `messages.send` wants. Text + HTML, UTF-8 throughout. */

const b64 = (bytes: Uint8Array): string => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

const wrap76 = (s: string) => s.replace(/.{1,76}/g, "$&\r\n").trimEnd();

/** Header values with non-ASCII text become one encoded word per ~40 chars of source. */
export function encodeHeader(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  const words: string[] = [];
  let chunk = "";
  for (const ch of value) {
    if (new TextEncoder().encode(chunk + ch).length > 42) {
      words.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${b64(new TextEncoder().encode(w))}?=`).join("\r\n ");
}

const encodeRecipient = (r: Recipient) =>
  r.name && /[^\x20-\x7e]/.test(r.name)
    ? `${encodeHeader(r.name)} <${r.address}>`
    : formatRecipient(r);

export type MimeAttachment = {
  filename: string;
  type: string;
  bytes: Uint8Array;
  /** Inline parts are images the HTML refers to as `cid:<contentId>`. */
  inline?: boolean;
  contentId?: string | null;
};

export type MimeInput = {
  from: Recipient;
  to: Recipient[];
  cc?: Recipient[];
  bcc?: Recipient[];
  subject: string;
  html: string;
  text: string;
  messageId: string;
  attachments?: MimeAttachment[];
  /** @deprecated use `attachments` with `inline: true`. */
  inline?: { contentId: string; filename: string; type: string; bytes: Uint8Array }[];
  inReplyTo?: string | null;
  references?: string[];
  date?: Date;
};

const safeName = (name: string) => encodeHeader(name.replace(/["\r\n]/g, "_"));

/**
 * multipart/mixed (files) ⊃ multipart/related (inline images) ⊃ multipart/alternative (text,
 * html). Each layer only when there is something to put in it.
 */
export function buildMime(input: MimeInput): string {
  const boundary = (tag: string) => `=_easel_${tag}_${crypto.randomUUID().replace(/-/g, "")}`;
  const headers: string[] = [
    `Date: ${(input.date ?? new Date()).toUTCString().replace("GMT", "+0000")}`,
    `From: ${encodeRecipient(input.from)}`,
    `To: ${input.to.map(encodeRecipient).join(", ")}`,
  ];
  if (input.cc?.length) headers.push(`Cc: ${input.cc.map(encodeRecipient).join(", ")}`);
  if (input.bcc?.length) headers.push(`Bcc: ${input.bcc.map(encodeRecipient).join(", ")}`);
  headers.push(`Subject: ${encodeHeader(input.subject.replace(/[\r\n]+/g, " "))}`);
  headers.push(`Message-ID: <${input.messageId}>`);
  if (input.inReplyTo) headers.push(`In-Reply-To: <${input.inReplyTo}>`);
  if (input.references?.length)
    headers.push(`References: ${input.references.map((r) => `<${r}>`).join(" ")}`);
  headers.push("MIME-Version: 1.0");

  const all: MimeAttachment[] = [
    ...(input.attachments ?? []),
    ...(input.inline ?? []).map((i) => ({ ...i, inline: true })),
  ];
  const inline = all.filter((a) => a.inline && a.contentId);
  const files = all.filter((a) => !(a.inline && a.contentId));

  const textPart = (type: string, body: string) =>
    `Content-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap76(b64(new TextEncoder().encode(body)))}\r\n`;
  const filePart = (a: MimeAttachment) =>
    `Content-Type: ${a.type}; name="${safeName(a.filename)}"\r\nContent-Transfer-Encoding: base64\r\n${
      a.inline && a.contentId ? `Content-ID: <${a.contentId}>\r\n` : ""
    }Content-Disposition: ${a.inline && a.contentId ? "inline" : "attachment"}; filename="${safeName(a.filename)}"\r\n\r\n${wrap76(b64(a.bytes))}\r\n`;
  /** A multipart entity: its Content-Type header line and its body. */
  const multipart = (subtype: string, parts: string[]) => {
    const b = boundary(subtype.slice(0, 3));
    return {
      type: `Content-Type: multipart/${subtype}; boundary="${b}"`,
      body: `${parts.map((p) => `--${b}\r\n${p}`).join("")}--${b}--\r\n`,
    };
  };

  let entity = multipart("alternative", [
    textPart("text/plain", input.text),
    textPart("text/html", input.html),
  ]);
  if (inline.length)
    entity = multipart("related", [
      `${entity.type}\r\n\r\n${entity.body}`,
      ...inline.map(filePart),
    ]);
  if (files.length)
    entity = multipart("mixed", [`${entity.type}\r\n\r\n${entity.body}`, ...files.map(filePart)]);
  headers.push(entity.type.replace(/^Content-Type: /, "Content-Type: "));
  return `${headers.join("\r\n")}\r\n\r\n${entity.body}`;
}

/** Gmail wants the message base64url-encoded. */
export const base64Url = (raw: string): string =>
  b64(new TextEncoder().encode(raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
