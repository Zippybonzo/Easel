import { workspacePath } from "@/lib/paths";
import { visibleUpdates } from "@/server/db/queries/updates";
import { requireShellContext } from "@/server/tenancy/shell";
import { viewerFormat } from "@/server/user-format";
import { Screen, ScreenHeader } from "@/ui/app/screen";
import { PageChrome } from "@/ui/app/shell";
import { UpdatesList } from "@/ui/app/updates-list";
import { cookies } from "next/headers";
import { TZ_COOKIE } from "../tz";

export const metadata = { title: "All updates" };

/** A zone the runtime knows, from the viewer's cookie, or UTC. */
function viewerZone(raw: string | undefined): string {
  if (!raw) return "UTC";
  try {
    const zone = decodeURIComponent(raw);
    new Intl.DateTimeFormat("en-GB", { timeZone: zone });
    return zone;
  } catch {
    return "UTC";
  }
}

export default async function UpdatesPage() {
  const ctx = await requireShellContext();
  const [{ entries, nextBefore }, jar, viewer] = await Promise.all([
    visibleUpdates(ctx, { limit: 100 }),
    cookies(),
    viewerFormat(ctx.user.id),
  ]);

  return (
    <>
      <PageChrome
        breadcrumbs={[
          {
            id: "updates",
            title: "All updates",
            href: workspacePath(ctx.workspace.slug, "updates"),
          },
        ]}
        meta={null}
      />
      <Screen>
        <ScreenHeader
          title="All updates"
          description="Everything that changed in this workspace."
        />
        <UpdatesList
          initial={entries}
          initialNextBefore={nextBefore}
          timeZone={
            viewer.format.chosen.timeZone
              ? viewer.format.timeZone
              : viewerZone(jar.get(TZ_COOKIE)?.value)
          }
          now={new Date().toISOString()}
        />
      </Screen>
    </>
  );
}
