"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { useWorkspace } from "./providers";

const RELOAD_AFTER_MS = 3000;

type Stage = "refreshed" | "reloaded";

const storageKey = (pathname: string, workspaceId: string) =>
  `easel:workspace-guard:${pathname}:${workspaceId}`;

function readStage(key: string): Stage | null {
  try {
    const value = sessionStorage.getItem(key);
    return value === "refreshed" || value === "reloaded" ? value : null;
  } catch {
    return null;
  }
}

function writeStage(key: string, stage: Stage | null): boolean {
  try {
    if (stage) sessionStorage.setItem(key, stage);
    else sessionStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function WorkspaceGuard({ workspaceId }: { workspaceId: string | null | undefined }) {
  const { workspace } = useWorkspace();
  const router = useRouter();
  const pathname = usePathname();
  const refreshing = useRef(false);

  useEffect(() => {
    if (!workspaceId) return;
    const key = storageKey(pathname, workspaceId);
    if (workspaceId === workspace.id) {
      refreshing.current = false;
      writeStage(key, null);
      return;
    }
    const reload = () => {
      if (writeStage(key, "reloaded")) window.location.reload();
    };
    const stage = readStage(key);
    if (stage === "reloaded") return;
    if (stage === "refreshed" && !refreshing.current) {
      reload();
      return;
    }
    if (!refreshing.current) {
      refreshing.current = true;
      writeStage(key, "refreshed");
      router.refresh();
    }
    const timer = setTimeout(reload, RELOAD_AFTER_MS);
    return () => clearTimeout(timer);
  }, [workspaceId, workspace.id, pathname, router]);

  return null;
}
