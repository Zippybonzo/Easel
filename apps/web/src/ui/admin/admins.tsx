"use client";

import { ADMIN_ROLES, type AdminRole, ROLE_INFO, isAdminRole } from "@/lib/admin-rbac";
import { api } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { ShieldCheck, UserMinus, UserPlus, Users } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { useToast } from "@/ui/toast";
import { useState } from "react";
import { useAdminCan } from "./access";
import { Badge, Section, SectionNote, Tag, When, userLabel } from "./common";
import { ConfirmDialog, adminLabelClass, useAdminAction } from "./confirm";
import { Table, Td, Th, Tr } from "./table";

type AdminUser = { id: string; discord_id: string; username: string; global_name: string | null };
type TableAdmin = AdminUser & { granted_at: string; note: string | null; role: string };

const ROLE_OPTIONS = ADMIN_ROLES.map((r) => ({ value: r, label: ROLE_INFO[r].label }));

export function AdminsScreen({
  envAdmins,
  unknownEnvIds,
  tableAdmins,
  selfId,
}: {
  envAdmins: AdminUser[];
  unknownEnvIds: string[];
  tableAdmins: TableAdmin[];
  selfId: string;
}) {
  const act = useAdminAction();
  const canManage = useAdminCan("admins.write");
  const [grantRole, setGrantRole] = useState<AdminRole>("admin");
  const { toast } = useToast();
  const [q, setQ] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<AdminUser[] | null>(null);
  const [granting, setGranting] = useState<AdminUser | null>(null);
  const [revoking, setRevoking] = useState<TableAdmin | null>(null);

  const search = async () => {
    if (!q.trim()) return;
    setSearching(true);
    try {
      const res = await api<{ users: AdminUser[] }>(
        `/api/admin/users?q=${encodeURIComponent(q.trim())}`,
      );
      setResults(res.users);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not search users. Try again.", {
        tone: "error",
      });
    } finally {
      setSearching(false);
    }
  };

  const name = (u: AdminUser) => (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="truncate">{userLabel(u)}</span>
      {u.id === selfId ? <Tag>You</Tag> : null}
    </span>
  );

  return (
    <>
      <Section title="Roles">
        <SectionNote>
          What each role can do in this console. Environment administrators are always owners.
        </SectionNote>
        <dl className="grid gap-2 sm:grid-cols-2">
          {ADMIN_ROLES.map((r) => (
            <div
              key={r}
              className="rounded-[8px] bg-[var(--bg-primary)] px-3.5 py-3 shadow-[var(--shadow-card)]"
            >
              <dt className="text-[14px] font-medium">{ROLE_INFO[r].label}</dt>
              <dd className="mt-0.5 text-[13px] leading-[18px] text-[var(--text-secondary)]">
                {ROLE_INFO[r].summary}
              </dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section title="Set in the environment">
        <SectionNote>
          These come from <code className="font-mono text-[12px]">PLATFORM_ADMIN_DISCORD_IDS</code>{" "}
          and can only be changed where the app is deployed.
        </SectionNote>
        {envAdmins.length || unknownEnvIds.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Person</Th>
                <Th>Discord id</Th>
                <Th>
                  <span className="sr-only">Role and source</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {envAdmins.map((u) => (
                <Tr key={u.id}>
                  <Td className="max-w-[320px]">{name(u)}</Td>
                  <Td className="whitespace-nowrap font-mono text-[13px] text-[var(--text-secondary)]">
                    {u.discord_id}
                  </Td>
                  <Td className="text-right">
                    <Badge tone="neutral">Owner · environment</Badge>
                  </Td>
                </Tr>
              ))}
              {unknownEnvIds.map((discordId) => (
                <Tr key={discordId}>
                  <Td className="text-[var(--text-tertiary)]">Has not signed in yet</Td>
                  <Td className="whitespace-nowrap font-mono text-[13px] text-[var(--text-secondary)]">
                    {discordId}
                  </Td>
                  <Td className="text-right">
                    <Badge tone="neutral">Owner · environment</Badge>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState
            compact
            icon={<ShieldCheck size={16} />}
            title="No environment administrators"
          />
        )}
      </Section>

      <Section title="Granted here">
        {tableAdmins.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Person</Th>
                <Th>Role</Th>
                <Th>Note</Th>
                <Th>Granted</Th>
                <Th>
                  <span className="sr-only">Actions</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {tableAdmins.map((u) => (
                <Tr
                  key={u.id}
                  menu={[
                    {
                      type: "item",
                      label: "Revoke access",
                      icon: <UserMinus size={15} />,
                      danger: true,
                      disabled: u.id === selfId || !canManage,
                      onSelect: () => setRevoking(u),
                    },
                  ]}
                >
                  <Td className="max-w-[320px]">{name(u)}</Td>
                  <Td className="whitespace-nowrap">
                    {canManage && u.id !== selfId ? (
                      <Select
                        value={isAdminRole(u.role) ? u.role : "admin"}
                        options={ROLE_OPTIONS}
                        aria-label={`Role for ${userLabel(u)}`}
                        onValueChange={(role) =>
                          void act(
                            () =>
                              api(`/api/admin/admins/${u.id}`, { method: "PATCH", json: { role } }),
                            "Role changed",
                          ).catch(() => {})
                        }
                      />
                    ) : (
                      <Badge tone="neutral">
                        {ROLE_INFO[isAdminRole(u.role) ? u.role : "admin"].label}
                      </Badge>
                    )}
                  </Td>
                  <Td className="max-w-[280px] truncate text-[var(--text-secondary)]">
                    <span title={u.note ?? undefined}>{u.note ?? ""}</span>
                  </Td>
                  <Td className="whitespace-nowrap text-[var(--text-secondary)]">
                    <When at={u.granted_at} />
                  </Td>
                  <Td className="text-right">
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={u.id === selfId || !canManage}
                      onClick={() => setRevoking(u)}
                    >
                      Revoke
                    </Button>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState
            compact
            icon={<ShieldCheck size={16} />}
            title="No one has been granted access here"
            description="Find someone below to let them use this console."
          />
        )}
      </Section>

      {canManage ? (
        <Section title="Grant access">
          <form
            className="mb-3 flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void search();
            }}
          >
            <Input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Username or Discord id"
              aria-label="Find a user by username or Discord id"
              className="w-full sm:w-[280px]"
            />
            <Button type="submit" variant="outline" loading={searching} disabled={!q.trim()}>
              Search
            </Button>
          </form>
          {results ? (
            results.length ? (
              <Table>
                <thead>
                  <tr>
                    <Th>Person</Th>
                    <Th>Discord id</Th>
                    <Th>
                      <span className="sr-only">Actions</span>
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((u) => (
                    <Tr
                      key={u.id}
                      menu={[
                        {
                          type: "item",
                          label: "Grant access",
                          icon: <UserPlus size={15} />,
                          onSelect: () => setGranting(u),
                        },
                      ]}
                    >
                      <Td className="max-w-[320px]">{name(u)}</Td>
                      <Td className="whitespace-nowrap font-mono text-[13px] text-[var(--text-secondary)]">
                        {u.discord_id}
                      </Td>
                      <Td className="text-right">
                        <Button size="sm" variant="outline" onClick={() => setGranting(u)}>
                          Grant access
                        </Button>
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <EmptyState
                compact
                icon={<Users size={16} />}
                title="No users match"
                description="They need to have signed in to Easel at least once."
              />
            )
          ) : null}
        </Section>
      ) : null}

      <ConfirmDialog
        open={!!granting}
        onOpenChange={(o) => !o && setGranting(null)}
        title="Grant platform access?"
        description={
          granting ? `${userLabel(granting)} will be able to use this console.` : undefined
        }
        confirmLabel="Grant access"
        reasonLabel="Note"
        reasonPlaceholder="Optional, for example who asked for this"
        minReason={0}
        onConfirm={async (note) => {
          if (!granting) return;
          await act(
            () =>
              api("/api/admin/admins", {
                method: "POST",
                json: { userId: granting.id, note: note || undefined, role: grantRole },
              }),
            "Access granted",
          );
        }}
      >
        <div className="mb-3">
          <label htmlFor="grant-role" className={adminLabelClass}>
            Role
          </label>
          <Select
            id="grant-role"
            value={grantRole}
            options={ROLE_OPTIONS}
            onValueChange={(v) => isAdminRole(v) && setGrantRole(v)}
            className="w-full justify-between bg-[var(--bg-hover)]"
          />
          <p className="mt-1 text-[12px] text-[var(--text-tertiary)]">
            {ROLE_INFO[grantRole].summary}
          </p>
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(o) => !o && setRevoking(null)}
        title="Revoke platform access?"
        description={
          revoking ? `${userLabel(revoking)} will lose access to this console.` : undefined
        }
        confirmLabel="Revoke access"
        destructive
        onConfirm={async () => {
          if (!revoking) return;
          await act(
            () => api(`/api/admin/admins/${revoking.id}`, { method: "DELETE" }),
            "Access revoked",
          );
        }}
      />
    </>
  );
}
