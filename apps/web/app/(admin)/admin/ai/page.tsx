import { adminOrNotFound } from "@/server/admin/guard";
import { listWorkspaceAi } from "@/server/ai/admin";
import { getPlatformAi } from "@/server/ai/config";
import { AiConsole } from "@/ui/admin/ai/ai-console";
import { PageHeader } from "@/ui/admin/common";
import { AdminChrome } from "@/ui/admin/shell";

export const metadata = { title: "AI" };

export default async function AdminAiPage() {
  await adminOrNotFound("ai.read");
  const [platform, workspaces] = await Promise.all([getPlatformAi(), listWorkspaceAi()]);
  return (
    <>
      <AdminChrome trail={[{ title: "AI", href: "/admin/ai" }]} />
      <PageHeader
        title="AI"
        description="Which workspaces get AI, which models they can use and what it costs."
      />
      <AiConsole initialPlatform={platform} workspaces={workspaces} />
    </>
  );
}
