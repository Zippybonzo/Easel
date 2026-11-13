import { Button } from "@/ui/button";
import { StatusScreen } from "@/ui/status-screen";
import Link from "next/link";

export default function NotFound() {
  return (
    <>
      <title>Page not found · Easel</title>
      <StatusScreen
        title="Page not found"
        description="It may have been moved or deleted, or you may not have access to it. Check the link, or ask the person who shared it."
        actions={
          <Button asChild variant="outline">
            <Link href="/">Go home</Link>
          </Button>
        }
      />
    </>
  );
}
