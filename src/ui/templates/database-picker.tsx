"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { Dialog, DialogContent } from "../dialog";
import { Skeleton } from "../skeleton";

const LazyDatabasePicker = dynamic(() => import("./database-picker-body"), {
  ssr: false,
  loading: () => (
    <div className="flex flex-col gap-4 p-6">
      <Skeleton className="mx-auto h-8 w-full max-w-[440px]" />
      <div className="grid gap-4 sm:grid-cols-3">
        <Skeleton className="h-[222px]" radius={12} />
        <Skeleton className="h-[222px]" radius={12} />
        <Skeleton className="h-[222px]" radius={12} />
      </div>
    </div>
  ),
});

export const OPEN_DATABASE_TEMPLATES_EVENT = "easel:open-database-templates";

export type DatabaseTemplateTarget =
  | { pageId: string }
  | {
      parentType: "teamspace" | "page" | "workspace_private";
      parentId: string | null;
      /** A blank database just made here, which a template takes the place of if untouched. */
      replaces?: string;
    };

export function openDatabaseTemplates(target: DatabaseTemplateTarget) {
  window.dispatchEvent(new CustomEvent(OPEN_DATABASE_TEMPLATES_EVENT, { detail: target }));
}

export function DatabaseTemplatesHost() {
  const [target, setTarget] = useState<DatabaseTemplateTarget | null>(null);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<DatabaseTemplateTarget | undefined>).detail;
      setTarget(detail ?? { parentType: "workspace_private", parentId: null });
    };
    window.addEventListener(OPEN_DATABASE_TEMPLATES_EVENT, handler);
    return () => window.removeEventListener(OPEN_DATABASE_TEMPLATES_EVENT, handler);
  }, []);

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && setTarget(null)}>
      <DialogContent
        maxWidth={1040}
        fullScreenOnMobile
        hideClose
        className="flex h-full flex-col md:h-[min(780px,88vh)]"
        aria-describedby={undefined}
      >
        {target ? (
          <LazyDatabasePicker
            key={"pageId" in target ? target.pageId : `${target.parentType}:${target.parentId}`}
            target={target}
            onDone={() => setTarget(null)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
