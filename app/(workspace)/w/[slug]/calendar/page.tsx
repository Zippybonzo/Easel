import { workspacePath } from "@/lib/paths";
import { requireShellContext } from "@/server/tenancy/shell";
import { PageChrome } from "@/ui/app/shell";
import { CalendarScreen } from "@/ui/calendar/calendar-screen";

export const metadata = { title: "Calendar" };

export default async function CalendarPage() {
  const auth = await requireShellContext();
  return (
    <>
      <PageChrome
        breadcrumbs={[
          {
            id: "calendar",
            title: "Calendar",
            href: workspacePath(auth.workspace.slug, "calendar"),
          },
        ]}
        meta={null}
      />
      <CalendarScreen />
    </>
  );
}
