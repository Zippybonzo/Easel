import { getAuth } from "@/server/auth/current-user";
import { listFailures } from "@/server/queue/failures";
import { JobsSettings } from "@/ui/app/settings/jobs";

export const metadata = { title: "Background jobs" };

export default async function JobsPage() {
  const auth = await getAuth();
  if (!auth || !["owner", "admin"].includes(auth.user.role))
    return <p className="text-[14px] text-[var(--text-secondary)]">Admins only.</p>;
  return <JobsSettings failures={await listFailures()} />;
}
