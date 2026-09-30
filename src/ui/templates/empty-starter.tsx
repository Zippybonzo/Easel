"use client";

import { apiPost } from "@/lib/fetcher";
import type { TemplateLayout } from "@/templates";
import {
  CalendarDays,
  Columns3,
  FileUp,
  GanttChart,
  LayoutGrid,
  LayoutTemplate,
  List,
  Table,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useToast } from "../toast";
import { OPEN_TEMPLATES_EVENT } from "./host";

const LAYOUTS: { layout: TemplateLayout; label: string; icon: React.ReactNode }[] = [
  { layout: "table", label: "Table", icon: <Table size={16} /> },
  { layout: "board", label: "Board", icon: <Columns3 size={16} /> },
  { layout: "list", label: "List", icon: <List size={16} /> },
  { layout: "calendar", label: "Calendar", icon: <CalendarDays size={16} /> },
  { layout: "timeline", label: "Timeline", icon: <GanttChart size={16} /> },
  { layout: "gallery", label: "Gallery", icon: <LayoutGrid size={16} /> },
];

function StarterRow({
  icon,
  children,
  onClick,
  disabled,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="easel-hover -ml-1.5 flex h-[30px] w-full max-w-[260px] items-center gap-2 rounded-[6px] px-1.5 text-left text-[14px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-50"
    >
      <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[var(--text-tertiary)]">
        {icon}
      </span>
      {children}
    </button>
  );
}

export function EmptyPageStarter({ pageId }: { pageId: string }) {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  const convert = async (layout: TemplateLayout) => {
    if (busy) return;
    setBusy(true);
    try {
      await apiPost(`/api/pages/${pageId}/convert-to-database`, { layout });
      window.dispatchEvent(new Event("easel:sidebar-refresh"));
      router.refresh();
    } catch (e) {
      toast((e as Error).message || "Could not create the database", { tone: "error" });
      setBusy(false);
    }
  };

  return (
    <div className="mb-4 mt-1 flex flex-col" data-testid="empty-page-starter">
      <p className="mb-1.5 text-[14px] text-[var(--text-tertiary)]">
        Press Enter to continue with an empty page, or pick a template
      </p>
      <StarterRow
        icon={<LayoutTemplate size={16} />}
        onClick={() =>
          window.dispatchEvent(new CustomEvent(OPEN_TEMPLATES_EVENT, { detail: { pageId } }))
        }
      >
        Templates
      </StarterRow>
      {LAYOUTS.map((item) => (
        <StarterRow
          key={item.layout}
          icon={item.icon}
          disabled={busy}
          onClick={() => convert(item.layout)}
        >
          {item.label}
        </StarterRow>
      ))}
      <StarterRow
        icon={<FileUp size={16} />}
        onClick={() =>
          window.dispatchEvent(new CustomEvent("easel:open-settings", { detail: "import" }))
        }
      >
        Import
      </StarterRow>
    </div>
  );
}
