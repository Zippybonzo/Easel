import { getAuth } from "@/server/auth/current-user";
import { getPrefs } from "@/server/db/queries/notifications";
import { NotificationSettings } from "@/ui/app/settings/notifications";

export const metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const auth = await getAuth();
  if (!auth) return null;
  return <NotificationSettings prefs={await getPrefs(auth.user.id)} />;
}
