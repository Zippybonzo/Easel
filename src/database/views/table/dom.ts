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
