import { MAX_INLINE_IMAGES, canInline } from "@/lib/mail/inline-images";

/**
 * Where files pasted or dropped on a compose window go. The window decides, not the body's
 * editor: BlockNote ranks a clipboard's text above its files, so an image copied in Finder
 * pasted as its file name, and one copied from a web page as a link to someone else's server.
 *
 *   inline   images the body shows and sending can carry (src/lib/mail/inline-images.ts),
 *            when they land in the body
 *   strip    everything else, as attachments, rather than vanishing on send
 *   passThrough  leave the event alone: there are no files, or the clipboard holds real text
 *            alongside a picture of it (Word, Excel and PowerPoint copy both), and the text is
 *            what was meant
 */
export type FileRoute = { inline: File[]; strip: File[]; passThrough: boolean };

/** The files a clipboard or drop carries, from `files` or, where that's empty, `items`. */
export function transferFiles(data: Pick<DataTransfer, "files" | "items"> | null): File[] {
  if (!data) return [];
  const files = Array.from(data.files ?? []);
  if (files.length) return files;
  return Array.from(data.items ?? [])
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile())
    .filter((file): file is File => !!file);
}

/** Whether an HTML fragment has words in it, not just images and markup. */
export function htmlHasText(html: string): boolean {
  const text = html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ");
  return /\S/.test(text);
}

export function routeFiles({
  files,
  html,
  inBody,
  inlineCount,
}: {
  files: File[];
  /** The transfer's text/html, if any. */
  html: string;
  /** Whether the paste or drop landed in the body's editor. */
  inBody: boolean;
  /** Images already in the body. */
  inlineCount: number;
}): FileRoute {
  const images = files.filter((f) => f.type.startsWith("image/"));
  const others = files.filter((f) => !f.type.startsWith("image/"));
  if (!files.length || (!others.length && htmlHasText(html)))
    return { inline: [], strip: [], passThrough: true };
  const inline: File[] = [];
  const strip = [...others];
  for (const image of images) {
    if (inBody && canInline(image) && inlineCount + inline.length < MAX_INLINE_IMAGES)
      inline.push(image);
    else strip.push(image);
  }
  return { inline, strip, passThrough: false };
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * A pasted screenshot arrives as "image.png", every time. Name it for when it was pasted
 * instead, so a message with three of them doesn't carry three files of the same name.
 */
export function namePasted(files: File[], now = new Date()): File[] {
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} at ${pad(now.getHours())}.${pad(now.getMinutes())}.${pad(now.getSeconds())}`;
  let n = 0;
  return files.map((file) => {
    const generic = /^image\.([a-z0-9]+)$/i.exec(file.name);
    if (!generic) return file;
    n++;
    const name = `Pasted image ${stamp}${n > 1 ? ` (${n})` : ""}.${generic[1]!.toLowerCase()}`;
    return new File([file], name, { type: file.type, lastModified: file.lastModified });
  });
}
