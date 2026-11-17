"use client";

import { Button } from "@/ui/button";
import { reloadOnceForChunkError } from "@/ui/error-boundary";
import { ErrorReference, StatusScreen } from "@/ui/status-screen";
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
      description="This page couldn’t be shown, but your content is safe."
      detail={error.digest ? <ErrorReference digest={error.digest} /> : null}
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
