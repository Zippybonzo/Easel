"use client";

import { newId } from "@/lib/ids";
import { createContext, useCallback, useContext, useEffect, useState } from "react";

export type Toast = {
  id: string;
  message: string;
  action?: { label: string; onClick: () => void };
  tone?: "default" | "error";
  duration?: number;
};

type ToastContextValue = {
  toast: (message: string, options?: Omit<Toast, "id" | "message">) => string;
  dismiss: (id: string) => void;
};

const ToastContext = createContext<ToastContextValue>({ toast: () => "", dismiss: () => {} });

export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback((message: string, options?: Omit<Toast, "id" | "message">) => {
    const id = newId();
    setToasts((prev) => [...prev.slice(-3), { id, message, ...options }]);
    return id;
  }, []);

  return (
    <ToastContext.Provider value={{ toast, dismiss }}>
      {children}
      <div
        className="pointer-events-none fixed bottom-4 left-4 z-[100] flex flex-col gap-2"
        role="status"
        aria-live="polite"
      >
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: string) => void }) {
  useEffect(() => {
    const timer = setTimeout(() => onDismiss(toast.id), toast.duration ?? 3000);
    return () => clearTimeout(timer);
  }, [toast, onDismiss]);

  return (
    <div
      className="pointer-events-auto flex max-w-[380px] items-center gap-3 rounded-[4px] bg-[#2f3437] px-3 py-2.5 text-[14px] text-white/90 easel-fade-up"
      style={{ boxShadow: "var(--shadow-popover)" }}
    >
      <span className={toast.tone === "error" ? "text-[#ff7369]" : ""}>{toast.message}</span>
      {toast.action ? (
        <button
          type="button"
          className="ml-auto shrink-0 font-medium text-[#529cca] hover:underline"
          onClick={() => {
            toast.action!.onClick();
            onDismiss(toast.id);
          }}
        >
          {toast.action.label}
        </button>
      ) : null}
    </div>
  );
}
