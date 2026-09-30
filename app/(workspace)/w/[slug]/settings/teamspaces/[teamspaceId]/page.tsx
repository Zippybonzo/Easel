import { workspacePath } from "@/lib/paths";
import { redirect } from "next/navigation";

export default async function TeamspaceDetail({
  params,
}: {
  params: Promise<{ slug: string; teamspaceId: string }>;
}) {
  const { slug } = await params;
  redirect(workspacePath(slug, "settings/teamspaces"));
}
