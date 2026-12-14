import { WorkspaceGuard } from "@/ui/app/workspace-guard";
import { UpgradeListener } from "@/ui/plans/upgrade-dialog";
import { ensureWorkspaceAccess } from "./access";

export default async function WorkspaceSlugLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const ctx = await ensureWorkspaceAccess(slug);
  return (
    <>
      <WorkspaceGuard workspaceId={ctx.workspace.id} />
      <UpgradeListener />
      {children}
    </>
  );
}
