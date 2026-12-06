"use client";

import { cn } from "@/lib/cn";
import { AlertTriangle, ArrowRight, Loader2 } from "@/ui/icons";
import { useMemo, useState } from "react";
import type { PropertyDTO } from "../../types";
import { type PreviewResult, type PreviewRow, plural } from "./api";

type Tab = "change" | "unmatched" | "ambiguous" | "same";

const STATUS_LABEL: Record<PreviewRow["status"], string> = {
  change: "",
  create: "",
  same: "No change",
  unmatched: "No match",
  ambiguous: "Several matches, skipped",
};

const EMPTY_LABEL: Record<Tab, string> = {
  change: "No rows will change.",
  unmatched: "Every row found a match.",
  ambiguous: "No rows were skipped.",
  same: "No rows are already up to date.",
};

export function PreviewPanel({
  preview,
  loading,
  error,
  pending,
  properties,
  sourceTitle,
}: {
  preview: PreviewResult | null;
  loading: boolean;
  error: string | null;
  pending: string | null;
  properties: PropertyDTO[];
  sourceTitle: string | null;
}) {
  const [tab, setTab] = useState<Tab>("change");
  const names = useMemo(() => new Map(properties.map((p) => [p.id, p.name])), [properties]);

  if (pending)
    return (
      <div className="dops-preview dops-preview-empty">
        <p>{pending} to see what will change.</p>
      </div>
    );
  if (error && !preview)
    return (
      <div className="dops-preview dops-preview-empty dops-preview-error" role="alert">
        <AlertTriangle size={14} className="shrink-0" aria-hidden />
        <p>{error}</p>
      </div>
    );
  if (!preview)
    return (
      <div className="dops-preview dops-preview-empty" role="status">
        <Loader2 size={14} className="easel-spin shrink-0" aria-hidden />
        <p>Working out what will change…</p>
      </div>
    );

  const t = preview.totals;
  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: "change", label: "Will change", count: t.changed + t.linkingNew },
    ...(sourceTitle
      ? [{ id: "unmatched" as const, label: "No match", count: t.unmatched - t.linkingNew }]
      : []),
    ...(t.skipped ? [{ id: "ambiguous" as const, label: "Skipped", count: t.skipped }] : []),
    { id: "same", label: "Already up to date", count: t.same },
  ];
  const rows = preview.sample.filter((r) =>
    tab === "change" ? r.status === "change" || r.status === "create" : r.status === tab,
  );

  return (
    <div className={cn("dops-preview", loading && "dops-preview-busy")} aria-busy={loading}>
      <div className="dops-summary">
        <span className="dops-summary-main">
          {t.changed + t.linkingNew
            ? `${plural(t.changed + t.linkingNew, "row")} will change`
            : "Nothing will change"}
          {t.cells > t.changed ? (
            <span className="dops-summary-sub"> · {plural(t.cells, "cell")}</span>
          ) : null}
        </span>
        <span className="dops-summary-sub">
          {plural(t.rows, "row")} checked
          {sourceTitle ? ` · ${t.matched.toLocaleString("en-GB")} matched` : ""}
          {t.ambiguous ? ` · ${plural(t.ambiguous, "row")} with several matches` : ""}
          {t.creates ? ` · ${plural(t.creates, "new row")} in ${sourceTitle}` : ""}
        </span>
        {loading ? (
          <Loader2 size={14} className="easel-spin dops-summary-spinner" aria-hidden />
        ) : null}
      </div>

      {preview.warnings.length || error ? (
        <div className="dops-warnings">
          {[...(error ? [error] : []), ...preview.warnings].map((w) => (
            <p key={w}>
              <AlertTriangle size={14} className="shrink-0" aria-hidden />
              <span>{w}</span>
            </p>
          ))}
        </div>
      ) : null}

      <div className="dops-tabs" role="tablist" aria-label="Preview">
        {tabs.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={tab === x.id}
            className="dops-tab"
            onClick={() => setTab(x.id)}
          >
            {x.label}
            <span className="dops-tab-count">{x.count.toLocaleString("en-GB")}</span>
          </button>
        ))}
      </div>

      {rows.length ? (
        <div className="dops-table" role="table">
          <div className="dops-tr dops-th" role="row">
            <span role="columnheader">Row</span>
            {sourceTitle ? (
              <span role="columnheader" className="dops-match">
                Match in {sourceTitle}
              </span>
            ) : null}
            <span role="columnheader">{tab === "change" ? "Before → after" : "Status"}</span>
          </div>
          {rows.map((r) => (
            <div key={r.pageId} className="dops-tr" role="row">
              <span className="dops-row-title" role="cell">
                {r.title}
              </span>
              {sourceTitle ? (
                <span className="dops-match" role="cell">
                  {r.status === "create" ? (
                    <span className="dops-new">New</span>
                  ) : r.matches.length ? (
                    <>
                      {r.matches[0]!.title}
                      {r.matches.length > 1 ? (
                        <span className="dops-more">+{r.matches.length - 1}</span>
                      ) : null}
                    </>
                  ) : (
                    <span className="dops-none">None</span>
                  )}
                </span>
              ) : null}
              <span className="dops-cells" role="cell">
                {r.cells.length && (r.status === "change" || r.status === "create") ? (
                  r.cells.map((c) => (
                    <span key={c.propertyId} className="dops-cell">
                      {r.cells.length > 1 || !sourceTitle ? (
                        <span className="dops-cell-name">{names.get(c.propertyId)}</span>
                      ) : null}
                      <span className={c.before ? "dops-before" : "dops-empty"}>
                        {c.before || "Empty"}
                      </span>
                      <ArrowRight size={14} className="dops-arrow" />
                      <span className={c.after ? "dops-after" : "dops-empty"}>
                        {c.after || "Empty"}
                      </span>
                    </span>
                  ))
                ) : (
                  <span className="dops-none">{STATUS_LABEL[r.status]}</span>
                )}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="dops-table-empty">{EMPTY_LABEL[tab]}</p>
      )}
      {(tabs.find((x) => x.id === tab)?.count ?? 0) > rows.length ? (
        <p className="dops-footnote">
          Showing the first {rows.length.toLocaleString("en-GB")}. Every row is included when you
          run it.
        </p>
      ) : null}
    </div>
  );
}
