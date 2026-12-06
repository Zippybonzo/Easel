/**
 * Which images can travel inside a message's body. Sending (src/server/mail/attachments.ts)
 * turns each one into a `cid:` part, and blanks any it can't, so the compose window uses the same
 * rules to decide what goes inline and what goes in the attachment strip.
 */

/** Never inline a format a mail client would run (SVG can carry script) or can't show. */
export const INLINE_IMAGE_TYPES = /^image\/(png|jpe?g|gif|webp)$/i;
export const MAX_INLINE_IMAGE_BYTES = 6 * 1024 * 1024;
export const MAX_INLINE_IMAGES = 12;

export const canInline = (file: { type: string; size: number }) =>
  INLINE_IMAGE_TYPES.test(file.type) && file.size <= MAX_INLINE_IMAGE_BYTES;
