import { adminOrNotFound } from "@/server/admin/guard";
import { ModelCatalog } from "@/ui/admin/ai/model-catalog";
import { PageHeader } from "@/ui/admin/common";
import { AdminChrome } from "@/ui/admin/shell";

export const metadata = { title: "Models" };

export default async function AdminAiModelsPage() {
  await adminOrNotFound();
  return (
    <>
      <AdminChrome
        trail={[
          { title: "AI", href: "/admin/ai" },
          { title: "Models", href: "/admin/ai/models" },
        ]}
      />
      <PageHeader
        title="Model catalog"
        description="Every model OpenRouter offers. Search, compare prices and see what each one can do before you give it to a workspace."
      />
      <ModelCatalog />
    </>
  );
}
