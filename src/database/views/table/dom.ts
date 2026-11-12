export type ScrollHost = HTMLElement | Window;

export const isWindow = (host: ScrollHost): host is Window =>
  host === window || !("getBoundingClientRect" in host);

export function scrollParentOf(node: HTMLElement | null): ScrollHost {
  let current = node?.parentElement ?? null;
  let fallback: HTMLElement | null = null;
  while (current && current !== document.body && current !== document.documentElement) {
    if (/(auto|scroll|overlay)/.test(getComputedStyle(current).overflowY)) {
      if (current.scrollHeight > current.clientHeight + 1) return current;
      fallback ??= current;
    }
    current = current.parentElement;
  }
  const page = document.scrollingElement;
  if (page && page.scrollHeight > page.clientHeight + 1) return window;
  return fallback ?? window;
}

export const viewportOf = (host: ScrollHost) =>
  isWindow(host)
    ? { top: 0, height: window.innerHeight }
    : { top: host.getBoundingClientRect().top, height: host.clientHeight };

export const scrollHostBy = (host: ScrollHost, dy: number) => {
  if (!dy) return;
  if (isWindow(host)) window.scrollBy({ top: dy });
  else host.scrollTop += dy;
};

export const isTextField = (node: Element | null): node is HTMLInputElement | HTMLTextAreaElement =>
  !!node &&
  (node instanceof HTMLTextAreaElement ||
    (node instanceof HTMLInputElement &&
      !["checkbox", "radio", "button", "submit", "range", "color", "file"].includes(node.type)));

export function setFieldValue(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  queueMicrotask(() => {
    setter?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    try {
      field.setSelectionRange(value.length, value.length);
    } catch {}
  });
}

export const inPopper = (node: Element | null) =>
  !!node?.closest("[data-radix-popper-content-wrapper], [role=dialog], [role=menu]");

export function focusWithin(cell: HTMLElement): "text" | "popover" | "none" {
  if (cell.querySelector("[aria-expanded=true]")) return "popover";
  const active = document.activeElement;
  if (isTextField(active) && cell.contains(active)) return "text";
  return "none";
}

export function activateCell(cell: HTMLElement): void {
  const content = cell.querySelector<HTMLElement>("[data-cell-content]") ?? cell;
  const field = content.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    "input:not([type=checkbox]):not([readonly]), textarea:not([readonly])",
  );
  if (field) {
    field.focus({ preventScroll: true });
    const end = field.value.length;
    try {
      field.setSelectionRange(end, end);
    } catch {}
    return;
  }
  content.querySelector<HTMLElement>("button:not([disabled]), [role=checkbox]")?.click();
}

export function copyText(text: string) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  return Promise.resolve();
}

/** True when a press at `clientX` lands on a row title's text, or the title is empty. */
export function onTitleText(target: EventTarget | null, clientX: number): boolean {
  const cell = (target as Element | null)?.closest?.("[data-cell]");
  const text = cell?.querySelector<HTMLElement>("[data-title-text]");
  if (!text || !text.textContent?.trim()) return true;
  const rect = text.getBoundingClientRect();
  return clientX >= rect.left - 2 && clientX <= rect.right + 2;
}

let measureCanvas: HTMLCanvasElement | null = null;

/** Puts a text field's caret at the character nearest `clientX`, as a click on text would. */
export function placeCaretAt(field: HTMLInputElement | HTMLTextAreaElement, clientX: number) {
  if (field instanceof HTMLTextAreaElement) return;
  const style = getComputedStyle(field);
  measureCanvas ??= document.createElement("canvas");
  const ctx = measureCanvas.getContext("2d");
  if (!ctx) return;
  ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const left =
    field.getBoundingClientRect().left +
    Number.parseFloat(style.paddingLeft || "0") -
    field.scrollLeft;
  const x = clientX - left;
  const text = field.value;
  let offset = text.length;
  for (let i = 1; i <= text.length; i++) {
    const width = ctx.measureText(text.slice(0, i)).width;
    if (width > x) {
      const before = ctx.measureText(text.slice(0, i - 1)).width;
      offset = x - before < width - x ? i - 1 : i;
      break;
    }
  }
  try {
    field.setSelectionRange(offset, offset);
  } catch {}
}
