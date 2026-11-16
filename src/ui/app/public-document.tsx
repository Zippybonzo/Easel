"use client";

import dynamic from "next/dynamic";
import { PageBodySkeleton } from "../skeleton";

// The same placeholder as a page loading inside the app, so a published page settles the same way.
const ReadOnlyEditor = dynamic(() => import("@/editor/editor").then((m) => m.ReadOnlyEditor), {
  ssr: false,
  loading: () => <PageBodySkeleton />,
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
