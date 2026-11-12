import { workspacePath } from "@/lib/paths";
import { listNotifications } from "@/server/db/queries/notifications";
import { requireShellContext } from "@/server/tenancy/shell";
import { InboxList } from "@/ui/app/inbox-list";
import { Screen, ScreenHeader } from "@/ui/app/screen";
import { PageChrome } from "@/ui/app/shell";

export const metadata = { title: "Inbox" };

export default async function InboxPage() {
  const auth = await requireShellContext();
  const notifications = await listNotifications(auth.user.id, auth.workspace.id, false, 100);
  return (
    <>
      <PageChrome
        breadcrumbs={[
          { id: "inbox", title: "Inbox", href: workspacePath(auth.workspace.slug, "inbox") },
        ]}
        meta={null}
      />
      <Screen>
        <ScreenHeader title="Inbox" />
        <InboxList notifications={notifications} />
      </Screen>
    </>
  );
}
