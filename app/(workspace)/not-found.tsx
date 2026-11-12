import { StatusScreen } from "@/ui/status-screen";
import Link from "next/link";

export default function WorkspaceNotFound() {
  return (
    <StatusScreen
      inShell
      title="Page not found"
      description="It may have been deleted, or you may not have access to it."
      actions={
        <Link
          href="/"
          className="easel-hover easel-press inline-flex h-8 items-center rounded-[8px] border border-[var(--border-strong)] px-3 text-[14px] font-medium hover:bg-[var(--bg-hover)]"
        >
          Go home
        </Link>
      }
    />
  );
}
