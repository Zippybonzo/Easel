import { badRequest } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { env } from "../cf";
import { getFile, isImage } from "../files";
import { fileObjectKey } from "../files";
import type { MailCtx } from "./store";

/**
 * Everything a draft carries that lives in Easel's file store, made ready to travel.
 *
 * Images pasted into the body are Easel uploads, served from /api/files/<id> behind a login a
 * recipient doesn't have. On send each one the member owns is attached to the message and the
 * block points at it with a `cid:` URL, so it shows in any mail client and survives forever.
 * Files attached to the draft (the chips above the footer) go as ordinary attachments.
 */

export type InlineImage = {
  contentId: string;
  filename: string;
  type: string;
  bytes: Uint8Array;
};

const FILE_URL = /^\/api\/files\/([0-9A-HJKMNP-TV-Z]{26})(?:[?#].*)?$/;
const MAX_IMAGES = 12;
const MAX_BYTES = 6 * 1024 * 1024;
// Never inline a format a mail client would run: SVG can carry script.
const SAFE_TYPES = /^image\/(png|jpe?g|gif|webp)$/i;

type Block = { props?: Record<string, unknown>; children?: unknown[]; type?: string };

export async function inlineUploadedImages(
  ctx: MailCtx,
  blocks: unknown[],
): Promise<{ blocks: unknown[]; images: InlineImage[] }> {
  const images: InlineImage[] = [];
  const cache = new Map<string, string>();

  async function walk(list: unknown[]): Promise<unknown[]> {
    const out: unknown[] = [];
    for (const raw of list) {
      if (!raw || typeof raw !== "object") {
        out.push(raw);
        continue;
      }
      const block = { ...(raw as Block) };
      if (block.type === "image" && typeof block.props?.url === "string") {
        const match = FILE_URL.exec(block.props.url);
        if (match) {
          const id = match[1]!;
          let cid = cache.get(id);
          if (!cid && images.length < MAX_IMAGES) {
            const file = await getFile(id);
            // Only the member's own uploads: sending must not exfiltrate someone else's file.
            if (
              file &&
              file.uploadedBy === ctx.userId &&
              isImage(file.mime) &&
              SAFE_TYPES.test(file.mime)
            ) {
              const key = fileObjectKey(file);
              const object = key ? await env().FILES.get(key) : null;
              if (object && object.size <= MAX_BYTES) {
                cid = `${newId().toLowerCase()}@easel`;
                images.push({
                  contentId: cid,
                  filename: file.name || "image",
                  type: file.mime,
                  bytes: new Uint8Array(await object.arrayBuffer()),
                });
                cache.set(id, cid);
              }
            }
          }
          block.props = { ...block.props, url: cid ? `cid:${cid}` : "" };
        }
      }
      if (Array.isArray(block.children)) block.children = await walk(block.children);
      out.push(block);
    }
    return out;
  }

  return { blocks: await walk(blocks), images };
}

// ── Attached files ──────────────────────────────────────────────────────────────────────────

/** What a mail provider will carry: well inside Gmail's and Email Service's 25 MB. */
export const MAX_ATTACHMENT_TOTAL = 20 * 1024 * 1024;
export const MAX_ATTACHMENTS = 20;

/** Never let a type a mail client might render as a page travel under its own label. */
const ACTIVE_TYPES =
  /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/javascript|application\/(x-)?javascript)$/i;

export type FileAttachment = { filename: string; type: string; bytes: Uint8Array };

/**
 * Loads the files attached to a draft. Only the member's own finished uploads: sending must
 * not exfiltrate someone else's file. Throws (bad request) past the size or count limit, so
 * the member hears why rather than the recipient getting half the files.
 */
export async function loadAttachedFiles(
  ctx: MailCtx,
  refs: { fileId: string; name?: string }[],
  budget = MAX_ATTACHMENT_TOTAL,
): Promise<FileAttachment[]> {
  const unique = [...new Map(refs.map((r) => [r.fileId, r])).values()];
  if (unique.length > MAX_ATTACHMENTS)
    throw badRequest(`Attach up to ${MAX_ATTACHMENTS} files to one message`);
  const out: FileAttachment[] = [];
  let total = 0;
  for (const ref of unique) {
    const file = await getFile(ref.fileId);
    if (!file || file.uploadedBy !== ctx.userId || file.status !== "ready")
      throw badRequest(
        `“${ref.name ?? "A file"}” can’t be attached. Remove it and attach it again.`,
      );
    total += file.size;
    if (total > budget) throw badRequest(attachmentLimitMessage());
    const key = fileObjectKey(file);
    const object = key ? await env().FILES.get(key) : null;
    if (!object) throw badRequest(`“${file.name}” is missing. Remove it and attach it again.`);
    out.push({
      filename: (ref.name || file.name || "attachment").replace(/[\r\n"]/g, "_").slice(0, 200),
      type: ACTIVE_TYPES.test(file.mime)
        ? "application/octet-stream"
        : file.mime || "application/octet-stream",
      bytes: new Uint8Array(await object.arrayBuffer()),
    });
  }
  return out;
}

export const attachmentLimitMessage = () =>
  `Attachments can add up to ${MAX_ATTACHMENT_TOTAL / 1024 / 1024} MB per message`;
