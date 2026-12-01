import { workspacePath } from "@/lib/paths";
import { requireShellContext } from "@/server/tenancy/shell";
import { PageChrome } from "@/ui/app/shell";
import { MailScreen } from "@/ui/mail/mail-screen";

export const metadata = { title: "Mail" };

export default async function MailPage() {
  const auth = await requireShellContext();
  return (
    <>
      <PageChrome
        breadcrumbs={[
          { id: "mail", title: "Mail", href: workspacePath(auth.workspace.slug, "mail") },
        ]}
        meta={null}
      />
      <MailScreen />
    </>
  );
}
