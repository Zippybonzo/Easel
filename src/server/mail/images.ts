import { newId } from "@/lib/ids";
import { env } from "../cf";
import { getFile, isImage } from "../files";
import { fileObjectKey } from "../files";
import type { MailCtx } from "./store";

/**
 * Images pasted into a draft are Easel uploads, served from /api/files/<id> behind a login a
 * recipient doesn't have. On send each one the member owns is attached to the message and the
 * block points at it with a `cid:` URL, so it shows in any mail client and survives forever.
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
