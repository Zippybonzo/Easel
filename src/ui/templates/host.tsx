"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { Dialog, DialogContent } from "../dialog";
import { Skeleton } from "../skeleton";
import type { TemplateTarget } from "./gallery";

const TemplateGallery = dynamic(() => import("./gallery").then((m) => m.TemplateGallery), {
  ssr: false,
  loading: () => (
    <div className="flex flex-col gap-4 p-6">
      <Skeleton className="mx-auto h-9 w-full max-w-[420px] rounded-[10px]" />
      <div className="grid gap-4 sm:grid-cols-3">
        <Skeleton className="h-[222px] rounded-[12px]" />
        <Skeleton className="h-[222px] rounded-[12px]" />
        <Skeleton className="h-[222px] rounded-[12px]" />
      </div>
    </div>
  ),
});

export const OPEN_TEMPLATES_EVENT = "easel:open-templates";

export function openTemplates(target?: TemplateTarget) {
  window.dispatchEvent(new CustomEvent(OPEN_TEMPLATES_EVENT, { detail: target }));
}

export function TemplatesHost() {
  const [target, setTarget] = useState<TemplateTarget | null>(null);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<TemplateTarget | undefined>).detail;
      setTarget(detail ?? { parentType: "workspace_private", parentId: null });
    };
    window.addEventListener(OPEN_TEMPLATES_EVENT, handler);
    return () => window.removeEventListener(OPEN_TEMPLATES_EVENT, handler);
  }, []);

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && setTarget(null)}>
      <DialogContent
        maxWidth={1120}
        fullScreenOnMobile
        className="flex h-full flex-col md:h-[min(780px,88vh)]"
        aria-describedby={undefined}
      >
        {target ? (
          <TemplateGallery
            target={target}
            className="min-h-0 flex-1"
            onDone={() => setTarget(null)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
