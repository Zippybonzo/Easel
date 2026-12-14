import { adminOrNotFound } from "@/server/admin/guard";
import { searchUsers } from "@/server/admin/users";
import { listAdminWorkspaces } from "@/server/admin/workspaces";
import { listAddresses } from "@/server/mail/admin";
import { Badge, PageHeader, Section, listHref } from "@/ui/admin/common";
import { SearchForm } from "@/ui/admin/search-form";
import { AdminChrome } from "@/ui/admin/shell";
import { smallLinkClass } from "@/ui/admin/table";
import { Avatar } from "@/ui/avatar";
import { EmptyState } from "@/ui/empty-state";
import { ChevronRight, Search } from "@/ui/icons";
import { WorkspaceIcon } from "@/ui/onboarding/workspace-icon";
import Link from "next/link";

export const metadata = { title: "Search" };

const SHOWN = 6;

const rowClass =
  "easel-hover flex min-h-9 items-center gap-2.5 rounded-[6px] px-2 py-1 hover:bg-[var(--bg-hover)]";

/** One search across workspaces, people and mail addresses, each with a link to its full list. */
export default async function AdminSearchPage({
  searchParams,
}: { searchParams: Promise<{ q?: string }> }) {
  await adminOrNotFound("users.read");
  const q = (await searchParams).q?.trim().slice(0, 100) || undefined;
  const [workspaces, people, mail] = q
    ? await Promise.all([
        listAdminWorkspaces({ q, limit: SHOWN + 1 }),
        searchUsers(q, "all", { limit: SHOWN + 1 }),
        listAddresses("all", q)
          .then((r) => r.addresses)
          .catch(() => []),
      ])
    : [[], [], []];
  const none = !workspaces.length && !people.length && !mail.length;
  return (
    <>
      <AdminChrome trail={[{ title: "Search", href: "/admin/search" }]} />
      <PageHeader
        title="Search"
        description="Workspaces, people and mail addresses in one place."
        actions={
          <SearchForm
            action="/admin/search"
            q={q}
            placeholder="Find a workspace or person"
            label="Search the console"
          />
        }
      />
      {!q ? (
        <EmptyState
          icon={<Search size={16} />}
          title="Search the console"
          description="Try a name, a username, a workspace address, an email or a Discord id."
        />
      ) : none ? (
        <EmptyState icon={<Search size={16} />} title={`Nothing matches “${q}”`} />
      ) : (
        <>
          {workspaces.length ? (
            <Section
              title="Workspaces"
              actions={
                workspaces.length > SHOWN ? (
                  <Link href={listHref("/admin/workspaces", { q })} className={smallLinkClass}>
                    All matches
                    <ChevronRight size={14} aria-hidden />
                  </Link>
                ) : undefined
              }
            >
              <ul className="flex flex-col">
                {workspaces.slice(0, SHOWN).map((w) => (
                  <li key={w.id}>
                    <Link href={`/admin/workspaces/${w.id}`} className={rowClass}>
                      <WorkspaceIcon name={w.name} iconFileId={null} size={20} />
                      <span className="min-w-0 flex-1 truncate text-[14px]">{w.name}</span>
                      <span className="hidden truncate font-mono text-[12px] text-[var(--text-tertiary)] sm:block">
                        /w/{w.slug}
                      </span>
                      <Badge>{w.status}</Badge>
                    </Link>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
          {people.length ? (
            <Section
              title="People"
              actions={
                people.length > SHOWN ? (
                  <Link href={listHref("/admin/users", { q })} className={smallLinkClass}>
                    All matches
                    <ChevronRight size={14} aria-hidden />
                  </Link>
                ) : undefined
              }
            >
              <ul className="flex flex-col">
                {people.slice(0, SHOWN).map((u) => (
                  <li key={u.id}>
                    <Link href={`/admin/users/${u.id}`} className={rowClass}>
                      <Avatar
                        name={u.global_name || u.username}
                        src={u.avatar_url}
                        userId={u.id}
                        size={22}
                      />
                      <span className="min-w-0 flex-1 truncate text-[14px]">
                        {u.global_name || u.username}
                      </span>
                      <span className="hidden truncate text-[12px] text-[var(--text-tertiary)] sm:block">
                        @{u.username}
                      </span>
                      {u.banned_at ? <Badge tone="banned">Banned</Badge> : null}
                    </Link>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
          {mail.length ? (
            <Section
              title="Mail addresses"
              actions={
                mail.length > SHOWN ? (
                  <Link
                    href={listHref("/admin/mail", { status: "all", q })}
                    className={smallLinkClass}
                  >
                    All matches
                    <ChevronRight size={14} aria-hidden />
                  </Link>
                ) : undefined
              }
            >
              <ul className="flex flex-col">
                {mail.slice(0, SHOWN).map((a) => (
                  <li key={a.id}>
                    <Link
                      href={listHref("/admin/mail", { status: "all", q: a.address })}
                      className={rowClass}
                    >
                      <span className="min-w-0 flex-1 truncate text-[14px]">{a.address}</span>
                      <Badge>{a.status}</Badge>
                    </Link>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
        </>
      )}
    </>
  );
}
