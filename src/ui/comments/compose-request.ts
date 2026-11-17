export type CommentRequest =
  | { kind: "compose"; pageId: string; blockId: string | null; quote: string }
  | { kind: "focus"; pageId: string; threadId: string };

export const COMMENT_REQUEST_EVENT = "easel:comment-request";

let pending: CommentRequest | null = null;

export function requestComment(request: CommentRequest) {
  pending = request;
  window.dispatchEvent(new CustomEvent(COMMENT_REQUEST_EVENT, { detail: request }));
}

export function takePendingComment(pageId: string): CommentRequest | null {
  if (!pending || pending.pageId !== pageId) return null;
  const request = pending;
  pending = null;
  return request;
}

export function blockQuote(blockId: string | null, threadId?: string): string {
  if (typeof document === "undefined") return "";
  if (threadId) {
    const marks = document.querySelectorAll(`[data-bn-thread-id="${CSS.escape(threadId)}"]`);
    const text = Array.from(marks)
      .map((m) => m.textContent ?? "")
      .join("")
      .trim();
    if (text) return text;
  }
  if (!blockId) return "";
  const block = document.querySelector(
    `[data-node-type="blockContainer"][data-id="${CSS.escape(blockId)}"] > .bn-block-content`,
  );
  return (block?.textContent ?? "").trim();
}

export function revealAnchor(blockId: string | null, threadId?: string) {
  const target =
    (threadId && document.querySelector(`[data-bn-thread-id="${CSS.escape(threadId)}"]`)) ||
    (blockId &&
      document.querySelector(
        `[data-node-type="blockContainer"][data-id="${CSS.escape(blockId)}"]`,
      ));
  if (!target) return;
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
  const flash = target.closest('[data-node-type="blockContainer"]') ?? (target as Element);
  flash.classList.add("easel-block-flash");
  setTimeout(() => flash.classList.remove("easel-block-flash"), 2000);
}
