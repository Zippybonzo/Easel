import { FindPageButton } from "@/ui/app/find-page-button";
import { NotFoundChrome } from "@/ui/app/not-found-chrome";
import { Button } from "@/ui/button";
import { StatusScreen } from "@/ui/status-screen";
import Link from "next/link";

export default function WorkspaceNotFound() {
  return (
    <>
      <title>Page not found · Easel</title>
      <NotFoundChrome title="Page not found" />
      <StatusScreen
        inShell
        title="Page not found"
        description="It may have been moved or deleted, or you may not have access to it. Search for it, or ask the person who shared it."
        actions={
          <>
            <FindPageButton />
            <Button asChild variant="outline">
              <Link href="/">Go home</Link>
            </Button>
          </>
        }
      />
    </>
  );
}
