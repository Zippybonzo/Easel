"use client";

import { useNavIntent } from "@/ui/app/nav-intent";
import { PendingPage } from "@/ui/app/pending-page";
import { useParams } from "next/navigation";

export default function PageLoading() {
  const params = useParams<{ pageId: string }>();
  const intent = useNavIntent();
  return <PendingPage pending={intent && intent.id === params?.pageId ? intent : null} />;
}
