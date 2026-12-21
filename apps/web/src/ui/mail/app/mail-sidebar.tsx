"use client";

import type { DatabaseStore } from "@/database/store";
import type { ViewDTO } from "@/database/types";
import { ViewIcon } from "@/database/ui/view-icon";
import { cn } from "@/lib/cn";
import { chipTextVar, chipVar } from "@/lib/colors";
import type { AccountDTO } from "@/lib/mail/types";
import { useDesktopMode, useInDesktop } from "@/ui/app/desktop-mode";
import { useWorkspace } from "@/ui/app/providers";
import { Avatar } from "@/ui/avatar";
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  FileText,
  Hourglass,
  Inbox,
  Layers,
  MoreHorizontal,
  Plus,
  Search,
  SendHorizontal,
  Settings,
  ShieldAlert,
  Sparkles,
  SquarePen,
  Trash2,
} from "@/ui/icons";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/ui/menu";
import { Tooltip } from "@/ui/tooltip";
import Link from "next/link";
import { useState } from "react";
import { ColorDot } from "../bits";
import { useMailApp } from "./context";
import { FOLDER_ORDER, type MailFolderKey, folderOf } from "./model";
import { SortableList } from "./sortable";
import { ViewMenuItems } from "./view-actions";

const row =
  "easel-hover group/row relative flex h-[30px] w-full min-w-0 select-none items-center gap-2 rounded-[6px] px-2 text-left text-[14px] text-[var(--sidebar-text,var(--text-secondary))] hover:bg-[var(--sidebar-hover,var(--bg-hover))]";
const activeRow =
  "bg-[var(--sidebar-active,var(--bg-active))] font-medium text-[var(--text-primary)] hover:bg-[var(--sidebar-active,var(--bg-active))]";

const FOLDER_ICON: Record<MailFolderKey, React.ReactNode> = {
  inbox: <Inbox size={16} />,
  all: <Layers size={16} />,
  sent: <SendHorizontal size={16} />,
  drafts: <FileText size={16} />,
  spam: <ShieldAlert size={16} />,
  trash: <Trash2 size={16} />,
};

export type SidebarProps = {
  store: DatabaseStore | null;
  views: ViewDTO[];
  activeViewId: string | null;
  quickSource: string | null;
  quickLabel: string | null;
  onView: (id: string) => void;
  onSource: (accountId: string | null) => void;
  onLabel: (labelId: string | null) => void;
  onAddView: () => void;
  onEditView: (view: ViewDTO) => void;
  onReorderViews: (ids: string[]) => void;
  onReorderLabels: (ids: string[]) => void;
  onShortcuts: () => void;
  /** Views can be dragged without a live store (Easel Desktop's sidebar view asks the tab). */
  reorderable?: boolean;
};

/**
 * Notion Mail's sidebar: who you are and a pen to write, Search, your Views, the fixed Mail
 * folders, then Settings. Views are the Mail database's views, so anything a database view can
 * be (any filter, sort, group, layout) can sit here. The account menu narrows every view to
 * one inbox.
 */
export function MailSidebar(props: SidebarProps) {
  const { boot, compose, openSettings, editLabel } = useMailApp();
  const { workspace } = useWorkspace();
  const [labelsOpen, setLabelsOpen] = useState(true);
  // In Easel Desktop the title bar searches and writes; its own view is just this sidebar.
  const inDesktop = useInDesktop();
  const sidebarView = useDesktopMode() === "sidebar";
  const folders = new Map<MailFolderKey, ViewDTO>();
  const own: ViewDTO[] = [];
  for (const v of props.views) {
    const f = folderOf(v);
    if (f && f !== "inbox" && !folders.has(f)) folders.set(f, v);
    else {
      if (f === "inbox" && !folders.has("inbox")) folders.set("inbox", v);
      own.push(v);
    }
  }
  // Views keep the database's order, which dragging them here changes.
  const inbox = folders.get("inbox");
  const views = own;
  const active = (v: ViewDTO) => v.id === props.activeViewId && !props.quickLabel;

  const viewRow = (v: ViewDTO, icon: React.ReactNode, badge?: number, sortable?: boolean) => {
    const Wrap = sortable ? "div" : "li";
    return (
      <Wrap key={v.id} className="group/view relative">
        <button
          type="button"
          onClick={() => props.onView(v.id)}
          aria-current={active(v) ? "page" : undefined}
          className={cn(row, active(v) && activeRow, "pr-7")}
        >
          <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--text-secondary)]">
            {icon}
          </span>
          <span className="min-w-0 flex-1 truncate">{v.name}</span>
          {badge ? (
            <span className="ml-auto shrink-0 text-[12px] tabular-nums text-[var(--text-tertiary)] group-hover/view:invisible">
              {badge > 999 ? "999+" : badge}
            </span>
          ) : null}
        </button>
        {!props.store && props.reorderable ? (
          <button
            type="button"
            aria-label={`Edit ${v.name}`}
            onClick={() => props.onEditView(v)}
            className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover/view:opacity-100"
          >
            <MoreHorizontal size={14} />
          </button>
        ) : null}
        {props.store ? (
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                aria-label={`${v.name} options`}
                className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover/view:opacity-100 data-[state=open]:opacity-100"
              >
                <MoreHorizontal size={14} />
              </button>
            </MenuTrigger>
            <MenuContent align="start" side="right" className="w-[220px]">
              <ViewMenuItems store={props.store} view={v} onEdit={() => props.onEditView(v)} />
            </MenuContent>
          </Menu>
        ) : null}
      </Wrap>
    );
  };

  return (
    <nav
      aria-label="Mail"
      className={cn(
        "flex h-full w-[248px] shrink-0 flex-col bg-[var(--sidebar-bg,var(--bg-secondary))] px-2 pb-2 pt-2",
        !sidebarView && "max-md:hidden",
      )}
    >
      <AccountSwitcher
        accounts={boot.accounts}
        source={props.quickSource}
        onSource={props.onSource}
        onCompose={compose}
        onSettings={() => openSettings("accounts")}
        workspaceSlug={workspace.slug}
        workspaceName={workspace.name}
      />

      {inDesktop ? null : (
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent("easel:mail-switcher"))}
          className={cn(row, "mt-1")}
        >
          <span className="flex h-5 w-5 shrink-0 items-center justify-center">
            <Search size={16} />
          </span>
          Search
          <span className="ml-auto text-[12px] text-[var(--text-tertiary)] opacity-0 group-hover/row:opacity-100">
            ⌘K
          </span>
        </button>
      )}

      <div className="-mx-2 mt-2 min-h-0 flex-1 overflow-y-auto px-2 easel-scroll">
        {views.length ? (
          <SectionTitle title="Views" onAdd={props.onAddView} addLabel="New view" />
        ) : null}
        <SortableList
          items={views}
          disabled={!props.store && !props.reorderable}
          onReorder={(ids) => props.onReorderViews(ids)}
          render={(v) =>
            viewRow(
              v,
              <ViewIcon view={v} size={16} />,
              v === inbox ? boot.folders.inbox.unread : undefined,
              true,
            )
          }
        />

        {folders.size ? <SectionTitle title="Mail" /> : null}
        <ul>
          {FOLDER_ORDER.map((key) => {
            const v = folders.get(key);
            if (!v) return null;
            return viewRow(
              v,
              v.icon ? <ViewIcon view={v} size={16} /> : FOLDER_ICON[key],
              key === "drafts"
                ? boot.draftCount
                : key === "spam"
                  ? boot.folders.spam.unread
                  : undefined,
            );
          })}
        </ul>

        <SectionTitle
          title="Labels"
          open={labelsOpen}
          onToggle={() => setLabelsOpen((o) => !o)}
          onAdd={() => editLabel(null)}
          addLabel="New label"
        />
        {labelsOpen ? (
          <>
            <SortableList
              items={boot.labels}
              onReorder={(ids) => props.onReorderLabels(ids)}
              render={(l) => (
                <div className="group/label relative">
                  <button
                    type="button"
                    onClick={() => props.onLabel(props.quickLabel === l.id ? null : l.id)}
                    aria-current={props.quickLabel === l.id ? "true" : undefined}
                    className={cn(row, props.quickLabel === l.id && activeRow, "pr-7")}
                  >
                    <span
                      className="inline-flex h-[20px] min-w-0 max-w-[170px] items-center gap-1 truncate rounded-[4px] px-1.5 text-[13px] leading-none"
                      style={{ background: chipVar(l.color), color: chipTextVar(l.color) }}
                    >
                      {l.auto ? <Sparkles size={10} className="shrink-0 opacity-75" /> : null}
                      <span className="truncate">{l.name}</span>
                    </span>
                    {l.count ? (
                      <span className="ml-auto shrink-0 text-[12px] tabular-nums text-[var(--text-tertiary)] group-hover/label:invisible">
                        {l.count}
                      </span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    aria-label={`Edit ${l.name}`}
                    onClick={() => editLabel(l)}
                    className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover/label:opacity-100"
                  >
                    <MoreHorizontal size={14} />
                  </button>
                </div>
              )}
            />
            <ul>
              {boot.labels.length === 0 ? (
                <li>
                  <button
                    type="button"
                    onClick={() => editLabel(null, boot.ai)}
                    className={cn(row, "text-[var(--text-tertiary)]")}
                  >
                    <span className="flex h-5 w-5 items-center justify-center">
                      <Plus size={14} />
                    </span>
                    {boot.ai ? "Make an Auto label" : "Make a label"}
                  </button>
                </li>
              ) : null}
            </ul>
          </>
        ) : null}
      </div>

      <div className="mt-2 flex flex-col">
        <button type="button" onClick={() => openSettings("general")} className={row}>
          <span className="flex h-5 w-5 shrink-0 items-center justify-center">
            <Settings size={16} />
          </span>
          Settings
        </button>
        <div className="mt-1 flex items-center gap-1 px-1">
          <Tooltip label={`Back to ${workspace.name}`}>
            <Link
              href={`/w/${workspace.slug}`}
              aria-label={`Back to ${workspace.name}`}
              className="easel-hover flex h-7 items-center gap-1.5 rounded-[6px] px-1.5 text-[12px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
            >
              <ArrowLeft size={13} />
              <span className="max-w-[150px] truncate">{workspace.name}</span>
            </Link>
          </Tooltip>
          <Tooltip label="Keyboard shortcuts" shortcut="?">
            <button
              type="button"
              aria-label="Keyboard shortcuts"
              onClick={props.onShortcuts}
              className="easel-hover ml-auto flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
            >
              <CircleHelp size={16} />
            </button>
          </Tooltip>
        </div>
      </div>
    </nav>
  );
}

function SectionTitle({
  title,
  open,
  onToggle,
  onAdd,
  addLabel,
}: {
  title: string;
  open?: boolean;
  onToggle?: () => void;
  onAdd?: () => void;
  addLabel?: string;
}) {
  return (
    <div className="group/section mt-4 flex h-[26px] items-center px-2 first:mt-1">
      <button
        type="button"
        onClick={onToggle}
        disabled={!onToggle}
        aria-expanded={onToggle ? open : undefined}
        className="flex flex-1 items-center gap-1 text-left text-[12px] font-medium text-[var(--text-tertiary)] enabled:hover:text-[var(--text-secondary)]"
      >
        {title}
        {onToggle ? (
          <ChevronRight
            size={11}
            className={cn(
              "opacity-0 transition-transform group-hover/section:opacity-100",
              open && "rotate-90",
            )}
          />
        ) : null}
      </button>
      {onAdd ? (
        <Tooltip label={addLabel ?? "Add"}>
          <button
            type="button"
            aria-label={addLabel ?? "Add"}
            onClick={onAdd}
            className="flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] opacity-0 hover:bg-[var(--bg-active)] hover:text-[var(--text-secondary)] focus-visible:opacity-100 group-hover/section:opacity-100"
          >
            <Plus size={14} />
          </button>
        </Tooltip>
      ) : null}
    </div>
  );
}

function AccountSwitcher({
  accounts,
  source,
  onSource,
  onCompose,
  onSettings,
  workspaceSlug,
  workspaceName,
}: {
  accounts: AccountDTO[];
  source: string | null;
  onSource: (id: string | null) => void;
  onCompose: () => void;
  onSettings: () => void;
  workspaceSlug: string;
  workspaceName: string;
}) {
  const { user } = useWorkspace();
  const inDesktop = useInDesktop();
  const current = accounts.find((a) => a.id === source) ?? null;
  const live = accounts.filter((a) => a.kind !== "retired");
  const attention = live.some(
    (a) => a.status === "active" && (a.syncState === "needs_reauth" || a.syncState === "error"),
  );
  return (
    <div className="flex items-center gap-1">
      <Menu>
        <MenuTrigger asChild>
          <button
            type="button"
            className="easel-hover flex h-[38px] min-w-0 flex-1 items-center gap-2 rounded-[6px] px-1.5 text-left hover:bg-[var(--sidebar-hover,var(--bg-hover))] data-[state=open]:bg-[var(--sidebar-hover,var(--bg-hover))]"
          >
            <Avatar name={user.name} src={user.avatarUrl} userId={user.id} size={22} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1 truncate text-[14px] font-medium text-[var(--text-primary)]">
                <span className="truncate">{user.name}</span>
                <ChevronDown size={12} className="shrink-0 text-[var(--text-tertiary)]" />
              </span>
              <span className="block truncate text-[11px] leading-[14px] text-[var(--text-tertiary)]">
                {current
                  ? current.address
                  : live.length > 1
                    ? `${live.length} inboxes`
                    : (live[0]?.address ?? "No inbox yet")}
              </span>
            </span>
            {attention ? (
              <AlertTriangle
                size={13}
                className="shrink-0 text-[var(--color-text-orange,#d9730d)]"
              />
            ) : null}
          </button>
        </MenuTrigger>
        <MenuContent align="start" className="w-[280px]">
          <MenuLabel>Inboxes</MenuLabel>
          <MenuItem
            icon={<Inbox size={15} />}
            onSelect={() => onSource(null)}
            hint={source ? undefined : "✓"}
          >
            All inboxes
          </MenuItem>
          {live.map((a) => {
            const pending = a.status === "pending";
            const broken = a.syncState === "needs_reauth" || a.syncState === "error";
            return (
              <MenuItem
                key={a.id}
                disabled={pending}
                icon={
                  pending ? (
                    <Hourglass size={14} />
                  ) : (
                    <span className="flex w-4 justify-center">
                      <ColorDot color={a.color} size={8} />
                    </span>
                  )
                }
                description={
                  pending
                    ? "Waiting for approval"
                    : broken
                      ? (a.syncError ?? "Needs attention")
                      : a.kind === "worker"
                        ? "Easel address"
                        : a.kind === "gmail"
                          ? "Gmail"
                          : a.kind === "outlook"
                            ? "Outlook"
                            : "IMAP"
                }
                onSelect={() => onSource(a.id)}
                hint={a.id === source ? "✓" : a.unread ? String(a.unread) : undefined}
              >
                {a.address}
              </MenuItem>
            );
          })}
          <MenuSeparator />
          <MenuItem icon={<Plus size={15} />} onSelect={onSettings}>
            Add an inbox
          </MenuItem>
          <MenuItem icon={<Settings size={15} />} onSelect={onSettings}>
            Mail settings
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon={<ArrowLeft size={15} />}
            onSelect={() => {
              window.location.href = `/w/${workspaceSlug}`;
            }}
          >
            Back to {workspaceName}
          </MenuItem>
        </MenuContent>
      </Menu>
      {inDesktop ? null : (
        <Tooltip label="New email" shortcut="C">
          <button
            type="button"
            aria-label="New email"
            onClick={onCompose}
            className="easel-hover flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--sidebar-hover,var(--bg-hover))] hover:text-[var(--text-primary)]"
          >
            <SquarePen size={16} />
          </button>
        </Tooltip>
      )}
    </div>
  );
}
