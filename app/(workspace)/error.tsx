"use client";

import { Button } from "@/ui/button";
import { reloadOnceForChunkError } from "@/ui/error-boundary";
import { StatusScreen } from "@/ui/status-screen";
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
    <StatusScreen
      inShell
      title="Something went wrong"
      description="This page could not be displayed. Your content is safe, so try again or reload the page."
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
