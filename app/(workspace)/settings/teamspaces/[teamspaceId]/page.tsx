import { redirect } from "next/navigation";

export default async function TeamspaceDetail({
  params,
}: {
  params: Promise<{ teamspaceId: string }>;
}) {
  await params;
  redirect("/settings/teamspaces");
}
