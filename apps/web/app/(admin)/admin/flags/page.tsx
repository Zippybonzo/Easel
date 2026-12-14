import { adminOrNotFound } from "@/server/admin/guard";
import { listFlags } from "@/server/flags/flags";
import { PageHeader } from "@/ui/admin/common";
import { FlagsScreen } from "@/ui/admin/flags";
import { AdminChrome } from "@/ui/admin/shell";

export const metadata = { title: "Feature flags" };

export default async function FlagsPage() {
  await adminOrNotFound("flags.read");
  const flags = await listFlags();
  return (
    <>
      <AdminChrome trail={[{ title: "Flags", href: "/admin/flags" }]} />
      <PageHeader
        title="Feature flags"
        description="Ship features dark, open them to a plan or a share of workspaces, and switch them off if they misbehave."
      />
      <FlagsScreen flags={flags} />
    </>
  );
}
