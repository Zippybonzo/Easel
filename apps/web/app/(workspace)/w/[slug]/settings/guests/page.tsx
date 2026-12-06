import { isWorkspaceAdmin } from "@/server/tenancy/context";
import { listGuests, seatUsage } from "@/server/tenancy/invites";
import { requireShellContext } from "@/server/tenancy/shell";
import { GuestsSettings } from "@/ui/app/settings/guests";

export const metadata = { title: "Guests" };

export default async function GuestsPage() {
  const auth = await requireShellContext();
  if (!isWorkspaceAdmin(auth)) return <GuestsSettings canManage={false} />;
  const [guests, seats] = await Promise.all([
    listGuests(auth.workspace.id, auth.user),
    seatUsage(auth.workspace.id),
  ]);
  return <GuestsSettings guests={guests} seats={seats} canManage />;
}
