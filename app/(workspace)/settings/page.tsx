import { getAuth } from "@/server/auth/current-user";
import { AccountSettings } from "@/ui/app/settings/account";

export const metadata = { title: "My account" };

export default async function AccountPage() {
  const auth = await getAuth();
  if (!auth) return null;
  return (
    <AccountSettings
      user={{
        id: auth.user.id,
        name: auth.user.globalName || auth.user.username,
        username: auth.user.username,
        avatarUrl: auth.user.avatarUrl,
        email: auth.user.email,
        role: auth.user.role,
      }}
    />
  );
}
