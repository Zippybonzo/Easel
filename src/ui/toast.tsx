"use client";

import { newId } from "@/lib/ids";
import { formatCombo, matches } from "@/lib/keyboard";
import { CheckCircle2, TriangleAlert, X } from "@/ui/icons";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export type Toast = {
  id: string;
  message: string;
  action?: { label: string; onClick: () => void };
  tone?: "default" | "error" | "success";
  duration?: number;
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

  const toast = useCallback((message: string, options?: Omit<Toast, "id" | "message">) => {
    const id = newId();
    setToasts((prev) => [...prev.slice(-3), { id, message, ...options }]);
    return id;
  }, []);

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

function ToastItem({
  toast,
  leaving,
  onDismiss,
}: { toast: Toast; leaving: boolean; onDismiss: () => void }) {
  const [paused, setPaused] = useState(false);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  // A toast that offers an action or reports an error stays until it's dismissed (or pushed
  // out by newer ones), so there's always time to reach Undo with the keyboard. An offer that
  // is only a shortcut (not an Undo) may set its own duration and go by itself.
  const lingers =
    (!!toast.action && (isUndo(toast) || toast.duration === undefined)) || toast.tone === "error";
  useEffect(() => {
    if (paused || leaving || lingers) return;
    const timer = setTimeout(() => dismissRef.current(), toast.duration ?? 3500);
    return () => clearTimeout(timer);
  }, [paused, leaving, lingers, toast.duration]);

  const icon =
    toast.tone === "error" ? (
      <TriangleAlert size={15} className="shrink-0 text-[#ff7369]" />
    ) : toast.tone === "success" ? (
      <CheckCircle2 size={15} className="shrink-0 text-[#4dab9a]" />
    ) : null;

  return (
    <div
      data-leaving={leaving}
      className="easel-toast pointer-events-auto flex max-w-[min(380px,calc(100vw-32px))] items-center gap-2.5 rounded-[8px] bg-[var(--bg-tooltip)] py-2.5 pl-3 pr-2 text-[14px] text-white/90"
      style={{ boxShadow: "var(--shadow-popover)" }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {icon}
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{toast.message}</span>
      {toast.action ? (
        <button
          type="button"
          className="easel-hover shrink-0 rounded-[6px] px-1.5 py-0.5 font-medium text-[#75b7f0] hover:bg-white/10"
          onClick={() => {
            toast.action!.onClick();
            onDismiss();
          }}
        >
          {toast.action.label}
          {isUndo(toast) ? (
            <kbd suppressHydrationWarning className="ml-1.5 font-sans text-[12px] text-white/60">
              {formatCombo("mod+z")}
            </kbd>
          ) : null}
        </button>
      ) : null}
      <button
        type="button"
        aria-label="Dismiss"
        className="easel-hover easel-tap-target flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] text-white/50 hover:bg-white/10 hover:text-white/80"
        onClick={onDismiss}
      >
        <X size={14} />
      </button>
    </div>
  );
}
