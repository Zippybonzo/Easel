"use client";

import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader } from "../dialog";
import { TemplateGallery, type TemplateTarget } from "./gallery";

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
        maxWidth={1080}
        fullScreenOnMobile
        className="flex h-[min(720px,85vh)] flex-col"
        aria-describedby={undefined}
      >
        <DialogHeader title="Templates" />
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
