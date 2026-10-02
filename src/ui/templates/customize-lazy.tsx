"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "../skeleton";

export const TemplateCustomizer = dynamic(() => import("./customize"), {
  ssr: false,
  loading: () => (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-6 md:flex-row">
      <Skeleton className="h-40 w-full md:h-full md:w-[300px]" />
      <Skeleton className="min-h-[200px] flex-1 rounded-[12px]" />
    </div>
  ),
});
