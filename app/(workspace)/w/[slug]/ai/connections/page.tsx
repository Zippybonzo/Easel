import { workspacePath } from "@/lib/paths";
import { requireShellContext } from "@/server/tenancy/shell";
import { ConnectionsList } from "@/ui/ai/connections/list";
import { Screen } from "@/ui/app/screen";
import { PageChrome } from "@/ui/app/shell";

export const metadata = { title: "Connected tools" };

export default async function ConnectionsPage() {
  const ctx = await requireShellContext();
  return (
    <>
      <PageChrome
        breadcrumbs={[
          {
            id: "ai-connections",
            title: "Connected tools",
            href: workspacePath(ctx.workspace.slug, "ai/connections"),
          },
        ]}
        meta={null}
      />
      <Screen>
        <ConnectionsList />
      </Screen>
    </>
  );
}
