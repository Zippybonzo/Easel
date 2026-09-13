"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "../skeleton";

const ReadOnlyEditor = dynamic(() => import("@/editor/editor").then((m) => m.ReadOnlyEditor), {
  ssr: false,
  loading: () => (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-[20px] w-full" />
      <Skeleton className="h-[20px] w-[92%]" />
      <Skeleton className="h-[20px] w-[70%]" />
    </div>
  ),
});

export function PublicDocument({
  content,
  font,
  smallText,
}: {
  content: any[];
  font: "default" | "serif" | "mono";
  smallText: boolean;
}) {
  return <ReadOnlyEditor content={content} font={font} smallText={smallText} />;
}
