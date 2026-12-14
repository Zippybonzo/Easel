import { adminOrNotFound } from "@/server/admin/guard";
import { ModelCatalog } from "@/ui/admin/ai/model-catalog";
import { PageHeader } from "@/ui/admin/common";
import { AdminChrome } from "@/ui/admin/shell";

export const metadata = { title: "Models" };

export default async function AdminAiModelsPage() {
  await adminOrNotFound("ai.read");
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
        description="Every model OpenRouter offers. Compare prices and abilities before giving one to a workspace."
      />
      <ModelCatalog />
    </>
  );
}
