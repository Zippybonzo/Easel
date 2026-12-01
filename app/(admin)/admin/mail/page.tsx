import { adminOrNotFound } from "@/server/admin/guard";
import { listAddresses } from "@/server/mail/admin";
import { PageHeader } from "@/ui/admin/common";
import { MailAddressList, MailAddressTabs } from "@/ui/admin/mail-addresses";
import { AdminChrome } from "@/ui/admin/shell";

export const metadata = { title: "Mail addresses" };

const STATUSES = ["pending", "active", "all"] as const;

export default async function MailAddressesPage({
  searchParams,
}: { searchParams: Promise<{ status?: string; q?: string }> }) {
  await adminOrNotFound();
  const { status: raw, q: rawQ } = await searchParams;
  const status = STATUSES.find((s) => s === raw) ?? "pending";
  const q = rawQ?.trim().slice(0, 100) || undefined;
  const { addresses, counts } = await listAddresses(status, q);
  return (
    <>
      <AdminChrome trail={[{ title: "Mail", href: "/admin/mail" }]} />
      <PageHeader
        title="Mail addresses"
        description="People ask for an address on your mail domain here. Once approved it is theirs for good: only a platform admin can release it or hand it to someone else."
      />
      <MailAddressTabs status={status} counts={counts} q={q} />
      <MailAddressList
        key={`${status}:${q ?? ""}`}
        addresses={addresses}
        status={status}
        filtered={!!q}
      />
    </>
  );
}
