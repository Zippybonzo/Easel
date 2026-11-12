"use client";

import { Button } from "@/ui/button";
import { reloadOnceForChunkError } from "@/ui/error-boundary";
import { StatusScreen } from "@/ui/status-screen";
import { useEffect } from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    reloadOnceForChunkError(error);
  }, [error]);

  return (
    <StatusScreen
      title="Something went wrong"
      description="Easel hit an unexpected problem. Your content is safe, so try again or reload."
      detail={error.digest ? `Error ID: ${error.digest}` : null}
      actions={
        <>
          <Button variant="outline" onClick={reset}>
            Try again
          </Button>
          <Button variant="subtle" onClick={() => window.location.reload()}>
            Reload page
          </Button>
        </>
      }
    />
  );
}
