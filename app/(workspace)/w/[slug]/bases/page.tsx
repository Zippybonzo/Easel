import { BasesIndex } from "@/bases/ui/bases-index";
import { workspacePath } from "@/lib/paths";
import { requireShellContext } from "@/server/tenancy/shell";
import { PageChrome } from "@/ui/app/shell";

export const metadata = { title: "Bases" };

export default async function BasesPage() {
  const ctx = await requireShellContext();
  return (
    <>
      <PageChrome
        breadcrumbs={[
          { id: "bases", title: "Bases", href: workspacePath(ctx.workspace.slug, "bases") },
        ]}
        meta={null}
      />
      <BasesIndex canCreate={ctx.role !== "guest"} />
    </>
  );
}
