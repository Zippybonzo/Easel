import { adminOrNotFound } from "@/server/admin/guard";
import { pendingRequestCount } from "@/server/admin/requests";
import { AdminShell } from "@/ui/admin/shell";

export const metadata = { title: "Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await adminOrNotFound();
  const pending = await pendingRequestCount();
  return (
    <AdminShell pending={pending} userName={admin.user.globalName || admin.user.username}>
      {children}
    </AdminShell>
  );
}
