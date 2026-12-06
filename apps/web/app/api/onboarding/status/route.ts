import { pendingRequestCount } from "@/server/admin/requests";
import { json, requireAuthContext, route } from "@/server/api/handler";
import { unreadCount } from "@/server/db/queries/notifications";
import { listPlatformNotifications } from "@/server/notifications/platform";
import { requireWorkspaceContext } from "@/server/tenancy/context";
import { tenancyEnabled } from "@/server/tenancy/flags";
import { platformAdminKind } from "@/server/tenancy/platform";
import { myRequests } from "@/server/tenancy/requests";

/**
 * Where a person's workspace requests stand, polled by the workspace switcher and /welcome so
 * an answer shows up without a reload. Platform admins also get the number waiting for review.
 */
export const GET = route(async () => {
  const auth = await requireAuthContext();
  const admin = auth.tokenWorkspaceId ? null : await platformAdminKind(auth.user);
  const [requests, notifications, pendingReview, current] = await Promise.all([
    myRequests(auth.user.id),
    listPlatformNotifications(auth.user.id, { unreadOnly: true, limit: 20 }),
    admin ? pendingRequestCount() : Promise.resolve(null),
    requireWorkspaceContext().catch(() => null),
  ]);
  return json({
    enabled: tenancyEnabled(),
    requests,
    notifications,
    platformAdmin: !!admin,
    pendingReview,
    unread: current ? await unreadCount(auth.user.id, current.workspace.id) : null,
  });
});
