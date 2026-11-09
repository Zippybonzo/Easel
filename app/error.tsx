"use client";

import { reloadOnceForChunkError } from "@/ui/error-boundary";
import { useEffect } from "react";

export default function GlobalError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => {
    reloadOnceForChunkError(error);
  }, [error]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-[24px] font-bold [text-wrap:balance]">Something went wrong</h1>
      <p className="max-w-[420px] text-[14px] text-[var(--text-secondary)] [overflow-wrap:anywhere]">
        {error.message}
      </p>
      <button
        type="button"
        onClick={reset}
        className="easel-hover easel-press mt-2 inline-flex h-9 items-center rounded-[8px] bg-[var(--accent)] px-4 text-[14px] font-medium text-white hover:bg-[var(--accent-hover)]"
      >
        Try again
      </button>
    </main>
  );
}
