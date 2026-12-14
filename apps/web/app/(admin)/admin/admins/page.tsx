import { listPlatformAdmins } from "@/server/admin/admins";
import { adminOrNotFound } from "@/server/admin/guard";
import { AdminsScreen } from "@/ui/admin/admins";
import { PageHeader } from "@/ui/admin/common";
import { AdminChrome } from "@/ui/admin/shell";

export const metadata = { title: "Platform admins" };

export default async function AdminsPage() {
  const admin = await adminOrNotFound("admins.read");
  const { envAdmins, unknownEnvIds, tableAdmins } = await listPlatformAdmins();
  return (
    <>
      <AdminChrome trail={[{ title: "Admins", href: "/admin/admins" }]} />
      <PageHeader
        title="Platform admins"
        description="People who can use this console, and what each role lets them do."
      />
      <AdminsScreen
        envAdmins={envAdmins}
        unknownEnvIds={unknownEnvIds}
        tableAdmins={tableAdmins}
        selfId={admin.user.id}
      />
    </>
  );
}
