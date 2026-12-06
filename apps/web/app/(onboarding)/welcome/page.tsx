import { pendingRequestCount } from "@/server/admin/requests";
import { getAuth } from "@/server/auth/current-user";
import { listPlatformNotifications } from "@/server/notifications/platform";
import { tenancyEnabled } from "@/server/tenancy/flags";
import { platformAdminKind } from "@/server/tenancy/platform";
import { myRequests } from "@/server/tenancy/requests";
import { listUserWorkspaces } from "@/server/tenancy/workspaces";
import { Welcome } from "@/ui/onboarding/welcome";
import { redirect } from "next/navigation";

export const metadata = { title: "Welcome" };

export default async function WelcomePage({
  searchParams,
}: { searchParams: Promise<{ unavailable?: string }> }) {
  const auth = await getAuth();
  if (!auth) redirect("/login?redirect=/welcome");
  const { unavailable } = await searchParams;
  const [memberships, requests, notices, adminKind] = await Promise.all([
    listUserWorkspaces(auth.user.id),
    myRequests(auth.user.id),
    listPlatformNotifications(auth.user.id, { unreadOnly: true, limit: 10 }),
    auth.tokenWorkspaceId ? Promise.resolve(null) : platformAdminKind(auth.user),
  ]);
  const reviewCount = adminKind ? await pendingRequestCount() : null;

  return (
    <Welcome
      name={auth.user.globalName || auth.user.username}
      enabled={tenancyEnabled()}
      unavailable={unavailable ?? null}
      workspaces={memberships
        .filter((m) => m.workspace.status !== "deleted" || m.membership.status === "active")
        .map((m) => ({
          id: m.workspace.id,
          slug: m.workspace.slug,
          name: m.workspace.name,
          iconFileId: m.workspace.iconFileId,
          guildIcon: m.workspace.discordGuildIcon,
          status: m.workspace.status,
          role: m.membership.role,
          membershipStatus: m.membership.status,
          membershipReason: m.membership.statusReason,
        }))}
      requests={requests}
      notices={notices.filter((n) => n.kind !== "workspace_request")}
      reviewCount={reviewCount}
    />
  );
}
