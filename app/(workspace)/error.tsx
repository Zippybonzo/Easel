"use client";

import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { reloadOnceForChunkError } from "@/ui/error-boundary";
import { TriangleAlert } from "lucide-react";
import { useEffect } from "react";

export default function WorkspaceError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    if (reloadOnceForChunkError(error)) return;
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-[480px] flex-col items-center justify-center pt-12">
      <EmptyState
        icon={<TriangleAlert size={18} />}
        title="Something went wrong"
        description="This page could not be displayed. Your content is safe, so try again or reload the page."
        action={
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={reset}>
              Try again
            </Button>
            <Button variant="subtle" onClick={() => window.location.reload()}>
              Reload page
            </Button>
          </div>
        }
      />
      {error.digest ? (
        <p className="text-[12px] text-[var(--text-tertiary)]">Error ID: {error.digest}</p>
      ) : null}
    </div>
  );
}
