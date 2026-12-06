import { FIRST_LINE_STORED, cleanLine } from "@/lib/page-title";

/**
 * The live first line of an untitled page, as it is typed. The server keeps `pages.first_line`
 * from the page's snapshots; this lets the sidebar, breadcrumbs and tab title follow the page
 * in the moment instead of after the next refresh.
 */
export const FIRST_LINE_EVENT = "easel:page-first-line";

export function announceFirstLine(id: string, firstLine: string): void {
  window.dispatchEvent(new CustomEvent(FIRST_LINE_EVENT, { detail: { id, firstLine } }));
}

export function onFirstLine(apply: (id: string, firstLine: string) => void): () => void {
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ id?: unknown; firstLine?: unknown } | null>).detail;
    if (!detail || typeof detail.id !== "string" || typeof detail.firstLine !== "string") return;
    apply(detail.id, detail.firstLine);
  };
  window.addEventListener(FIRST_LINE_EVENT, handler);
  return () => window.removeEventListener(FIRST_LINE_EVENT, handler);
}

/**
 * The first line the editor shows: the first block, in order, with words in it. Read from the
 * rendered blocks (BlockNote marks each with `data-content-type`), so it matches what the person
 * sees, and agrees with `firstLineOf` on the server for ordinary text.
 */
export function firstLineFromEditor(root: HTMLElement | null): string {
  if (!root) return "";
  for (const block of root.querySelectorAll<HTMLElement>("[data-content-type]")) {
    const type = block.dataset.contentType;
    let text: string;
    if (type === "table") {
      const row = [...block.querySelectorAll("tr")]
        .map((tr) =>
          [...tr.querySelectorAll("td, th")]
            .map((cell) => cleanLine(cell.textContent ?? ""))
            .filter(Boolean)
            .join(" · "),
        )
        .find(Boolean);
      text = row ?? "";
    } else {
      const inline = block.querySelector<HTMLElement>(".bn-inline-content");
      text = cleanLine(inline?.textContent ?? "");
    }
    if (text) return text.slice(0, FIRST_LINE_STORED);
  }
  return "";
}

/** Any block that is not an empty paragraph: the page has a body. */
export function editorHasContent(root: HTMLElement | null): boolean {
  if (!root) return false;
  for (const block of root.querySelectorAll<HTMLElement>("[data-content-type]")) {
    if (block.dataset.contentType !== "paragraph") return true;
    if ((block.textContent ?? "").replace(/[\s​]/g, "") !== "") return true;
  }
  return false;
}
