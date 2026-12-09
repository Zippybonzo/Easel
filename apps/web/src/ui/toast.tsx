"use client";

import { desktop } from "@/lib/desktop";
import { newId } from "@/lib/ids";
import { formatCombo, matches } from "@/lib/keyboard";
import { CheckCircle2, Info, TriangleAlert, X } from "@/ui/icons";
import {
  type CSSProperties,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { TOAST_ACTION_EVENT, TOAST_EVENT } from "./app/shell-events";

export type Toast = {
  id: string;
  message: string;
  action?: { label: string; onClick: () => void };
  tone?: "default" | "error" | "success" | "warning";
  /** How long it stays, in ms. Without one, it's worked out from the tone and the message. */
  duration?: number;
  /** Set again by a repeat of the same toast, to start its clock over. */
  repeats?: number;
};

type ToastContextValue = {
  toast: (message: string, options?: Omit<Toast, "id" | "message">) => string;
  dismiss: (id: string) => void;
};

const ToastContext = createContext<ToastContextValue>({ toast: () => "", dismiss: () => {} });

export const useToast = () => useContext(ToastContext);

/** The leaving slot's 40ms delay plus its 160ms collapse (`.easel-toast-slot` in globals.css). */
const EXIT_MS = 200;

const isUndo = (t: Toast) => t.action?.label === "Undo";

/** The most on screen at once; a newer one pushes the oldest out. */
const MAX_VISIBLE = 3;

/**
 * How long a toast stays. Everything goes by itself: errors and ones with a button take
 * longer, and a long message gets time to be read. Hovering or focusing one holds it.
 */
export function toastDuration(t: Pick<Toast, "message" | "tone" | "action" | "duration">): number {
  if (t.duration !== undefined) return t.duration;
  if (t.action) return t.action.label === "Undo" ? 8000 : 7000;
  const reading = Math.min(4000, Math.max(0, t.message.length - 40) * 45);
  if (t.tone === "error") return 5500 + reading;
  if (t.tone === "warning") return 4500 + reading;
  return 2500 + reading;
}

/** Easel Desktop's sidebar is its own view; its toasts show on the page instead. */
const inDesktopSidebar = () =>
  !!desktop() && /\/desktop-sidebar\/?$/.test(window.location.pathname);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [leaving, setLeaving] = useState<Set<string>>(new Set());

  const remove = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    setLeaving((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const dismiss = useCallback(
    (id: string) => {
      setLeaving((prev) => new Set(prev).add(id));
      setTimeout(() => remove(id), EXIT_MS);
    },
    [remove],
  );

  // Toasts raised in Desktop's sidebar view whose buttons wait for a press from the page.
  const forwarded = useRef(new Map<string, () => void>());

  const toast = useCallback((message: string, options?: Omit<Toast, "id" | "message">) => {
    const id = newId();
    if (inDesktopSidebar()) {
      // The sidebar is a strip: the page on screen shows it, centred.
      if (options?.action) forwarded.current.set(id, options.action.onClick);
      window.dispatchEvent(
        new CustomEvent(TOAST_EVENT, {
          detail: {
            id,
            message,
            tone: options?.tone,
            duration: options?.duration,
            actionLabel: options?.action?.label,
          },
        }),
      );
      return id;
    }
    setToasts((prev) => {
      // The same thing said again (a double click, two views reporting one event) is one toast
      // whose clock starts over, not a stack.
      const same = prev.find(
        (t) => t.message === message && (t.tone ?? "default") === (options?.tone ?? "default"),
      );
      if (same) {
        const next = {
          ...same,
          ...options,
          id: same.id,
          message,
          repeats: (same.repeats ?? 0) + 1,
        };
        return prev.map((t) => (t === same ? next : t));
      }
      return [...prev.slice(-(MAX_VISIBLE - 1)), { id, message, ...options }];
    });
    return id;
  }, []);

  // The page on screen shows what the sidebar raised, and passes a press of its button back.
  useEffect(() => {
    const onToast = (e: Event) => {
      const d = (e as CustomEvent).detail as
        | {
            id: string;
            message: string;
            tone?: Toast["tone"];
            duration?: number;
            actionLabel?: string;
          }
        | undefined;
      if (!d?.message) return;
      toast(d.message, {
        tone: d.tone,
        duration: d.duration,
        action: d.actionLabel
          ? {
              label: d.actionLabel,
              onClick: () =>
                window.dispatchEvent(new CustomEvent(TOAST_ACTION_EVENT, { detail: { id: d.id } })),
            }
          : undefined,
      });
    };
    const onAction = (e: Event) => {
      const id = (e as CustomEvent).detail?.id as string | undefined;
      const run = id ? forwarded.current.get(id) : undefined;
      if (id) forwarded.current.delete(id);
      run?.();
    };
    window.addEventListener(TOAST_EVENT, onToast);
    window.addEventListener(TOAST_ACTION_EVENT, onAction);
    return () => {
      window.removeEventListener(TOAST_EVENT, onToast);
      window.removeEventListener(TOAST_ACTION_EVENT, onAction);
    };
  }, [toast]);

  const value = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  // ⌘Z / Ctrl+Z outside a text field runs the newest Undo, so taking something back never
  // means chasing the toast.
  const toastsRef = useRef(toasts);
  toastsRef.current = toasts;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!matches(e, "mod+z") || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable='true']")) return;
      const latest = [...toastsRef.current].reverse().find((t) => t.action && isUndo(t));
      if (!latest?.action) return;
      e.preventDefault();
      latest.action.onClick();
      dismiss(latest.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {/* Bottom centre, clear of the sidebar's workspace and account row; on a phone, lifted
          above the floating Easel Agent button. */}
      <div
        className="pointer-events-none fixed bottom-[calc(16px+var(--safe-bottom))] left-1/2 z-[100] flex w-max max-w-[calc(100vw-32px)] -translate-x-1/2 flex-col items-center max-md:bottom-[calc(72px+var(--safe-bottom))]"
        role="status"
        aria-live="polite"
      >
        {toasts.map((t) => (
          <div key={t.id} className="easel-toast-slot" data-leaving={leaving.has(t.id)}>
            <div>
              <div className="pt-2">
                <ToastItem toast={t} leaving={leaving.has(t.id)} onDismiss={() => dismiss(t.id)} />
              </div>
            </div>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

const TONES = {
  default: { Icon: Info, accent: "var(--text-secondary)", tint: "var(--bg-hover)" },
  success: { Icon: CheckCircle2, accent: "var(--color-text-green)", tint: "var(--color-bg-green)" },
  error: { Icon: TriangleAlert, accent: "var(--color-text-red)", tint: "var(--color-bg-red)" },
  warning: {
    Icon: TriangleAlert,
    accent: "var(--color-text-orange)",
    tint: "var(--color-bg-orange)",
  },
} as const;

function ToastItem({
  toast,
  leaving,
  onDismiss,
}: { toast: Toast; leaving: boolean; onDismiss: () => void }) {
  const [held, setHeld] = useState(false);
  const [hidden, setHidden] = useState(false);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  // Nobody reads a toast in a window they're not looking at: its clock waits.
  useEffect(() => {
    const sync = () => setHidden(document.visibilityState === "hidden");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  const paused = held || hidden;
  // `repeats` is a dependency so the same toast said again starts its clock over.
  useEffect(() => {
    if (paused || leaving) return;
    const timer = setTimeout(() => dismissRef.current(), toastDuration(toast));
    return () => clearTimeout(timer);
  }, [paused, leaving, toast.message, toast.tone, toast.action, toast.duration, toast.repeats]);

  const { Icon, accent, tint } = TONES[toast.tone ?? "default"];

  return (
    <div
      data-leaving={leaving}
      data-tone={toast.tone ?? "default"}
      className="easel-toast pointer-events-auto flex max-w-[min(420px,calc(100vw-32px))] items-center gap-2.5 rounded-[10px] border bg-[var(--bg-primary)] py-2 pl-2 pr-1.5 text-[14px] leading-5 text-[var(--text-primary)]"
      style={
        {
          borderColor: `color-mix(in srgb, ${accent} 40%, var(--border-strong))`,
          boxShadow: "var(--shadow-popover)",
        } as CSSProperties
      }
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <span
        aria-hidden
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
        style={{ background: tint, color: accent }}
      >
        <Icon size={14} />
      </span>
      <span className="min-w-0 flex-1 py-0.5 [overflow-wrap:anywhere]">{toast.message}</span>
      {toast.action ? (
        <button
          type="button"
          className="easel-hover shrink-0 rounded-[6px] px-2 py-0.5 font-medium text-[var(--accent-text)] hover:bg-[var(--bg-hover)]"
          onClick={() => {
            toast.action!.onClick();
            onDismiss();
          }}
        >
          {toast.action.label}
          {isUndo(toast) ? (
            <kbd
              suppressHydrationWarning
              className="ml-1.5 font-sans text-[12px] text-[var(--text-tertiary)]"
            >
              {formatCombo("mod+z")}
            </kbd>
          ) : null}
        </button>
      ) : null}
      <button
        type="button"
        aria-label="Dismiss"
        className="easel-hover easel-tap-target flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
        onClick={onDismiss}
      >
        <X size={14} />
      </button>
    </div>
  );
}
