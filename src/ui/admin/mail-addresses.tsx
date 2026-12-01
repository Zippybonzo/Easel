"use client";

import { cn } from "@/lib/cn";
import { api, apiGet } from "@/lib/fetcher";
import type { AddressRow } from "@/server/mail/admin";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { Check, CheckCircle2, Mail, MoreHorizontal, Search, Shuffle, Trash2, X } from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { useToast } from "@/ui/toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge, FilterTabs, When, formatNumber } from "./common";
import { ConfirmDialog, adminLabelClass } from "./confirm";
import { SearchForm } from "./search-form";
import { Table, Td, Th, Tr, linkClass } from "./table";

type Status = "pending" | "active" | "all";

const TABS: { value: Status; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "active", label: "Active" },
  { value: "all", label: "All" },
];

const EMPTY: Record<Status, { title: string; description: string }> = {
  pending: {
    title: "Nothing to review",
    description: "When someone asks for an address, it waits here until you approve it.",
  },
  active: {
    title: "No addresses yet",
    description: "Approved addresses are listed here with the person they belong to.",
  },
  all: {
    title: "No addresses yet",
    description: "Requests and approved addresses both show up here.",
  },
};

export function MailAddressTabs({
  status,
  counts,
  q,
}: {
  status: Status;
  counts: { pending: number; active: number };
  q?: string;
}) {
  const href = (s: Status) => `/admin/mail?status=${s}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <FilterTabs
        label="Address status"
        tabs={TABS.map((t) => ({
          label: t.label,
          count:
            t.value === "pending"
              ? counts.pending
              : t.value === "active"
                ? counts.active
                : counts.pending + counts.active,
          href: href(t.value),
          active: t.value === status,
        }))}
      />
      <SearchForm
        action="/admin/mail"
        q={q}
        hidden={{ status }}
        placeholder="Address, name or email"
        label="Search addresses"
      />
    </div>
  );
}

type Dialog =
  | { kind: "reject"; row: AddressRow }
  | { kind: "release"; row: AddressRow }
  | { kind: "reassign"; row: AddressRow }
  | null;

const decide = (id: string, body: Record<string, unknown>) =>
  api(`/api/admin/mail/addresses/${id}`, { method: "POST", json: body });

export function MailAddressList({
  addresses,
  status,
  filtered,
}: {
  addresses: AddressRow[];
  status: Status;
  filtered: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<Dialog>(null);
  const [target, setTarget] = useState<UserHit | null>(null);

  const done = (id: string, leaves: boolean) => {
    if (leaves) setGone((prev) => new Set(prev).add(id));
    router.refresh();
  };

  const approve = async (row: AddressRow) => {
    setBusy(row.id);
    try {
      await decide(row.id, { action: "approve" });
      done(row.id, status === "pending");
      toast(`${row.address} is live`, { tone: "success" });
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn’t approve that. Try again.", {
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  };

  const shown = addresses.filter((a) => !gone.has(a.id));
  if (!shown.length)
    return (
      <EmptyState
        icon={status === "pending" ? <CheckCircle2 size={16} /> : <Mail size={16} />}
        title={filtered ? "No addresses match" : EMPTY[status].title}
        description={filtered ? "Try another search." : EMPTY[status].description}
      />
    );

  return (
    <>
      <Table>
        <thead>
          <tr>
            <Th>Address</Th>
            <Th>Person</Th>
            <Th>Requested</Th>
            <Th>Status</Th>
            <Th className="text-right">Mail</Th>
            <Th className="w-0">
              <span className="sr-only">Actions</span>
            </Th>
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => (
            <Tr key={row.id}>
              <Td className="max-w-[260px]">
                <div className="truncate font-mono text-[13px]" title={row.address}>
                  {row.address}
                </div>
                {row.name && row.name !== row.address.split("@")[0] ? (
                  <div className="truncate text-[12px] text-[var(--text-tertiary)]">{row.name}</div>
                ) : null}
              </Td>
              <Td className="max-w-[240px]">
                <Person row={row} />
              </Td>
              <Td className="whitespace-nowrap text-[var(--text-secondary)]">
                <When at={row.requestedAt} />
              </Td>
              <Td>
                <span className="flex items-center gap-1.5">
                  <Badge tone={row.status}>{row.status}</Badge>
                  {row.manageAddresses ? (
                    <span
                      className="text-[12px] text-[var(--text-tertiary)]"
                      title="May release their own addresses"
                    >
                      self-managed
                    </span>
                  ) : null}
                </span>
              </Td>
              <Td className="text-right tabular-nums text-[var(--text-secondary)]">
                {formatNumber(row.messageCount)}
              </Td>
              <Td className="whitespace-nowrap text-right">
                {row.status === "pending" ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Button
                      variant="subtle"
                      onClick={() => setDialog({ kind: "reject", row })}
                      disabled={busy === row.id}
                    >
                      <X size={14} aria-hidden />
                      Decline…
                    </Button>
                    <Button
                      variant="primary"
                      loading={busy === row.id}
                      onClick={() => void approve(row)}
                    >
                      {busy === row.id ? null : <Check size={14} aria-hidden />}
                      Approve
                    </Button>
                  </span>
                ) : (
                  <Menu>
                    <MenuTrigger asChild>
                      <Button
                        size="icon"
                        variant="subtle"
                        aria-label={`Actions for ${row.address}`}
                      >
                        <MoreHorizontal size={16} />
                      </Button>
                    </MenuTrigger>
                    <MenuContent align="end" className="w-[220px]">
                      <MenuItem
                        icon={<Shuffle size={15} />}
                        onSelect={() => {
                          setTarget(null);
                          setDialog({ kind: "reassign", row });
                        }}
                      >
                        Give to someone else…
                      </MenuItem>
                      <MenuSeparator />
                      <MenuItem
                        icon={<Trash2 size={15} />}
                        destructive
                        onSelect={() => setDialog({ kind: "release", row })}
                      >
                        Release address…
                      </MenuItem>
                    </MenuContent>
                  </Menu>
                )}
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>

      <ConfirmDialog
        open={dialog?.kind === "reject"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Decline ${dialog?.row.address ?? "this address"}?`}
        description="The request is removed, so the name is free to ask for again."
        confirmLabel="Decline"
        destructive
        reasonLabel="Reason"
        minReason={0}
        reasonHint="Optional. Recorded in the audit log."
        onConfirm={async (reason) => {
          const row = dialog!.row;
          await decide(row.id, { action: "reject", reason: reason || null });
          done(row.id, true);
          toast("Request declined");
        }}
      />
      <ConfirmDialog
        open={dialog?.kind === "release"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Release ${dialog?.row.address ?? "this address"}?`}
        description={
          <>
            Its mail and the pages in {dialog?.row.userName ?? "their"} Mail database are deleted,
            and the address becomes free for anyone to ask for. This can’t be undone.
          </>
        }
        confirmLabel="Release address"
        destructive
        reasonLabel="Reason"
        onConfirm={async (reason) => {
          const row = dialog!.row;
          await decide(row.id, { action: "release", reason });
          done(row.id, true);
          toast(`${row.address} released`);
        }}
      />
      <ConfirmDialog
        open={dialog?.kind === "reassign"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Give ${dialog?.row.address ?? "this address"} to someone else?`}
        description="Mail already received stays with its current owner. New mail goes to the person you pick."
        confirmLabel="Give address"
        confirmDisabled={!target || target.id === dialog?.row.userId}
        onConfirm={async () => {
          const row = dialog!.row;
          await decide(row.id, { action: "reassign", userId: target!.id });
          done(row.id, false);
          toast(`${row.address} now belongs to ${target!.label}`, { tone: "success" });
        }}
      >
        {dialog?.kind === "reassign" ? (
          <UserPicker value={target} onChange={setTarget} excludeId={dialog.row.userId} />
        ) : null}
      </ConfirmDialog>
    </>
  );
}

function Person({ row }: { row: AddressRow }) {
  const name = row.userName || row.userEmail || "Unknown person";
  return (
    <Link
      href={`/admin/users/${row.userId}`}
      className="flex min-w-0 items-center gap-1.5 rounded-[4px] outline-none hover:underline focus-visible:shadow-[var(--shadow-focus)]"
    >
      <Avatar name={name} userId={row.userId} size={18} />
      <span className="min-w-0">
        <span className="block truncate">{name}</span>
        {row.userEmail && row.userEmail !== name ? (
          <span className="block truncate text-[12px] text-[var(--text-tertiary)]">
            {row.userEmail}
          </span>
        ) : null}
      </span>
    </Link>
  );
}

type UserHit = { id: string; label: string; sub: string | null; avatarUrl: string | null };

/** Finds a person by name, username, email or Discord id (GET /api/admin/users?q=). */
function UserPicker({
  value,
  onChange,
  excludeId,
}: {
  value: UserHit | null;
  onChange: (user: UserHit | null) => void;
  excludeId: string;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<UserHit[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setHits([]);
      return;
    }
    let live = true;
    setLoading(true);
    const timer = window.setTimeout(() => {
      apiGet<{
        users: {
          id: string;
          username: string;
          global_name: string | null;
          avatar_url: string | null;
        }[];
      }>(`/api/admin/users?q=${encodeURIComponent(term)}`)
        .then((res) => {
          if (!live) return;
          setHits(
            res.users
              .filter((u) => u.id !== excludeId)
              .slice(0, 8)
              .map((u) => ({
                id: u.id,
                label: u.global_name || u.username,
                sub: u.global_name ? u.username : null,
                avatarUrl: u.avatar_url,
              })),
          );
        })
        .catch(() => live && setHits([]))
        .finally(() => live && setLoading(false));
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [q, excludeId]);

  if (value)
    return (
      <div>
        <span className={adminLabelClass}>New owner</span>
        <div className="flex items-center gap-2 rounded-[6px] px-2 py-1.5 shadow-[inset_0_0_0_1px_var(--border)]">
          <Avatar name={value.label} src={value.avatarUrl} userId={value.id} size={20} />
          <span className="min-w-0 flex-1 truncate text-[14px]">{value.label}</span>
          <Button size="sm" variant="subtle" onClick={() => onChange(null)}>
            Change
          </Button>
        </div>
      </div>
    );

  return (
    <div className="mb-3">
      <label htmlFor="mail-reassign-user" className={adminLabelClass}>
        New owner
      </label>
      <div className="relative">
        <Search
          size={14}
          aria-hidden
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
        />
        <input
          id="mail-reassign-user"
          type="search"
          autoComplete="off"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Name, email or Discord id"
          className="h-8 w-full rounded-[6px] bg-[var(--bg-input)] pl-8 pr-2 text-[14px] shadow-[inset_0_0_0_1px_var(--border)] outline-none placeholder:text-[var(--text-tertiary)] focus:shadow-[var(--shadow-focus)] [@media(pointer:coarse)]:text-[16px]"
        />
      </div>
      {q.trim().length >= 2 ? (
        <ul className="mt-1.5 max-h-[220px] overflow-auto rounded-[6px] shadow-[inset_0_0_0_1px_var(--border)]">
          {hits.length ? (
            hits.map((u) => (
              <li key={u.id}>
                <button
                  type="button"
                  onClick={() => onChange(u)}
                  className={cn(
                    "easel-hover flex w-full items-center gap-2 px-2 py-1.5 text-left text-[14px] outline-none hover:bg-[var(--bg-hover)] focus-visible:bg-[var(--bg-hover)]",
                  )}
                >
                  <Avatar name={u.label} src={u.avatarUrl} userId={u.id} size={20} />
                  <span className="min-w-0 flex-1 truncate">{u.label}</span>
                  {u.sub ? (
                    <span className="truncate text-[12px] text-[var(--text-tertiary)]">
                      {u.sub}
                    </span>
                  ) : null}
                </button>
              </li>
            ))
          ) : (
            <li className="px-2 py-2 text-[13px] text-[var(--text-tertiary)]">
              {loading ? "Searching…" : "No one matches"}
            </li>
          )}
        </ul>
      ) : null}
    </div>
  );
}
