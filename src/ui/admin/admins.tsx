"use client";

import { api } from "@/lib/fetcher";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { UserMinus, UserPlus } from "@/ui/icons";
import { Input } from "@/ui/inputs";
import { useState } from "react";
import { Badge, Section, When, userLabel } from "./common";
import { ConfirmDialog, useAdminAction } from "./confirm";
import { Table, Td, Th, Tr } from "./table";

type AdminUser = { id: string; discord_id: string; username: string; global_name: string | null };
type TableAdmin = AdminUser & { granted_at: string; note: string | null };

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
  const [q, setQ] = useState("");
  const [results, setResults] = useState<AdminUser[] | null>(null);
  const [granting, setGranting] = useState<AdminUser | null>(null);
  const [revoking, setRevoking] = useState<TableAdmin | null>(null);

  const search = async () => {
    if (!q.trim()) return;
    const res = await api<{ users: AdminUser[] }>(
      `/api/admin/users?q=${encodeURIComponent(q.trim())}`,
    );
    setResults(res.users);
  };

  return (
    <>
      <Section title="Set in the environment">
        <p className="mb-2 text-[13px] text-[var(--text-secondary)]">
          These come from PLATFORM_ADMIN_DISCORD_IDS and can only be changed where the app is
          deployed.
        </p>
        {envAdmins.length || unknownEnvIds.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Person</Th>
                <Th>Discord id</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {envAdmins.map((u) => (
                <Tr key={u.id}>
                  <Td>{userLabel(u)}</Td>
                  <Td className="font-mono text-[13px] text-[var(--text-secondary)]">
                    {u.discord_id}
                  </Td>
                  <Td>
                    <Badge tone="active">Environment</Badge>
                  </Td>
                </Tr>
              ))}
              {unknownEnvIds.map((discordId) => (
                <Tr key={discordId}>
                  <Td className="text-[var(--text-tertiary)]">Has not signed in yet</Td>
                  <Td className="font-mono text-[13px] text-[var(--text-secondary)]">
                    {discordId}
                  </Td>
                  <Td>
                    <Badge tone="active">Environment</Badge>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState compact title="No environment administrators" />
        )}
      </Section>

      <Section title="Granted here">
        {tableAdmins.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Person</Th>
                <Th>Note</Th>
                <Th>Granted</Th>
                <Th />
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
                      disabled: u.id === selfId,
                      onSelect: () => setRevoking(u),
                    },
                  ]}
                >
                  <Td>{userLabel(u)}</Td>
                  <Td className="text-[var(--text-secondary)]">{u.note ?? ""}</Td>
                  <Td className="whitespace-nowrap text-[var(--text-secondary)]">
                    <When at={u.granted_at} />
                  </Td>
                  <Td className="text-right">
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={u.id === selfId}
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
          <EmptyState compact title="No one has been granted access here" />
        )}
      </Section>

      <Section title="Grant access">
        <form
          className="mb-2 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Username or Discord id"
            className="w-[280px]"
          />
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
        {results ? (
          results.length ? (
            <Table>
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
                    <Td>{userLabel(u)}</Td>
                    <Td className="font-mono text-[13px] text-[var(--text-secondary)]">
                      {u.discord_id}
                    </Td>
                    <Td className="text-right">
                      <Button size="sm" variant="outline" onClick={() => setGranting(u)}>
                        Grant
                      </Button>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <EmptyState compact title="No users match" />
          )
        ) : null}
      </Section>

      <ConfirmDialog
        open={!!granting}
        onOpenChange={(o) => !o && setGranting(null)}
        title="Grant platform access"
        description={
          granting ? `${userLabel(granting)} will be able to use this console.` : undefined
        }
        confirmLabel="Grant"
        reasonLabel="Note"
        minReason={0}
        onConfirm={async (note) => {
          if (!granting) return;
          await act(
            () =>
              api("/api/admin/admins", {
                method: "POST",
                json: { userId: granting.id, note: note || undefined },
              }),
            "Access granted",
          );
        }}
      />
      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(o) => !o && setRevoking(null)}
        title="Revoke platform access"
        description={
          revoking ? `${userLabel(revoking)} will lose access to this console.` : undefined
        }
        confirmLabel="Revoke"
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
