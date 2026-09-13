import { getAuth } from "@/server/auth/current-user";
import { listNotifications } from "@/server/db/queries/notifications";
import { InboxList } from "@/ui/app/inbox-list";
import { PageChrome } from "@/ui/app/shell";

export const metadata = { title: "Inbox" };

export default async function InboxPage() {
  const auth = await getAuth();
  if (!auth) return null;
  const notifications = await listNotifications(auth.user.id, false, 100);
  return (
    <>
      <PageChrome breadcrumbs={[{ id: "inbox", title: "Inbox" }]} meta={null} />
      <div className="mx-auto w-full max-w-[760px] px-12 py-12">
        <h1 className="mb-6 text-[28px] font-bold">Inbox</h1>
        <InboxList notifications={notifications} />
      </div>
    </>
  );
}
