import { workspacePath } from "@/lib/paths";
import { listNotifications } from "@/server/db/queries/notifications";
import { requireShellContext } from "@/server/tenancy/shell";
import { InboxList } from "@/ui/app/inbox-list";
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
      <div className="mx-auto w-full max-w-[760px] px-4 py-8 sm:px-12 sm:py-12">
        <h1 className="mb-6 text-[28px] font-bold">Inbox</h1>
        <InboxList notifications={notifications} />
      </div>
    </>
  );
}
