"use client";

import { cn } from "@/lib/cn";
import { Globe } from "@/ui/icons";
import {
  type ButtonHTMLAttributes,
  type ReactNode,
  forwardRef,
  useEffect,
  useRef,
  useState,
} from "react";

export function Favicon({ url, size = 16 }: { url: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  let src = "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" || parsed.protocol === "http:")
      src = `${parsed.origin}/favicon.ico`;
  } catch {}
  if (!src || failed) return <Globe size={size} className="shrink-0 text-[var(--text-tertiary)]" />;
  return (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      referrerPolicy="no-referrer"
      className="shrink-0 rounded-[3px]"
      onError={() => setFailed(true)}
    />
  );
}

const isDarkTheme = (theme: string | undefined) => theme === "dark" || theme === "amoled";

export function useIsDark(): boolean {
  const [dark, setDark] = useState(
    () => typeof document !== "undefined" && isDarkTheme(document.documentElement.dataset.theme),
  );
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setDark(isDarkTheme(root.dataset.theme));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

export function BlockBar({
  children,
  className,
  pinned,
}: {
  children: ReactNode;
  className?: string;
  pinned?: boolean;
}) {
  return (
    <div
      contentEditable={false}
      data-pinned={pinned || undefined}
      className={cn("easel-block-bar", className)}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  );
}

export const BarButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; label: string }
>(({ active, label, className, children, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    aria-label={label}
    title={label}
    aria-pressed={active}
    data-active={active || undefined}
    className={cn("easel-bar-button", className)}
    onMouseDown={(e) => e.preventDefault()}
    {...props}
  >
    {children}
  </button>
));
BarButton.displayName = "BarButton";

export function BarDivider() {
  return <span className="easel-bar-divider" aria-hidden />;
}

export function CaptionField({
  value,
  editable,
  autoFocus,
  onCommit,
  onDone,
  placeholder = "Write a caption…",
}: {
  value: string;
  editable: boolean;
  autoFocus?: boolean;
  onCommit: (next: string) => void;
  onDone?: () => void;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  if (!editable)
    return value ? <figcaption className="easel-block-caption">{value}</figcaption> : null;

  const commit = () => {
    const next = draft.trim();
    if (next !== value) onCommit(next);
    onDone?.();
  };

  return (
    <figcaption className="easel-block-caption" contentEditable={false}>
      <input
        ref={ref}
        value={draft}
        placeholder={placeholder}
        aria-label="Caption"
        className="easel-caption-input"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            ref.current?.blur();
          } else if (e.key === "Escape") {
            e.preventDefault();
            setDraft(value);
            requestAnimationFrame(() => ref.current?.blur());
          }
        }}
      />
    </figcaption>
  );
}

export function useBlockWidth(): [(node: HTMLElement | null) => void, number] {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!node) return;
    setWidth(Math.round(node.getBoundingClientRect().width));
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [setNode, width];
}

export function startDrag(
  event: React.PointerEvent,
  onMove: (dx: number, dy: number) => void,
  onEnd: (dx: number, dy: number) => void,
) {
  event.preventDefault();
  event.stopPropagation();
  const target = event.currentTarget as HTMLElement;
  const startX = event.clientX;
  const startY = event.clientY;
  target.setPointerCapture(event.pointerId);
  document.documentElement.dataset.easelResizing = "true";
  const move = (e: PointerEvent) => onMove(e.clientX - startX, e.clientY - startY);
  const up = (e: PointerEvent) => {
    target.removeEventListener("pointermove", move);
    target.removeEventListener("pointerup", up);
    target.removeEventListener("pointercancel", up);
    delete document.documentElement.dataset.easelResizing;
    onEnd(e.clientX - startX, e.clientY - startY);
  };
  target.addEventListener("pointermove", move);
  target.addEventListener("pointerup", up);
  target.addEventListener("pointercancel", up);
}
