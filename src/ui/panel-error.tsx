"use client";

import { ErrorNotice } from "./error-boundary";

export function PanelError({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <div className="p-3">
      <ErrorNotice title={title} detail="Check your connection and try again." onRetry={onRetry} />
    </div>
  );
}
