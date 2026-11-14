"use client";

import { viewerTimezone } from "@/database/properties/date";
import { readLastChoice, writeLastChoice } from "@/lib/last-choice";
import { useState } from "react";
import { MenuItem, MenuSeparator } from "../menu";
import { useWorkspace } from "./providers";

const FORMATS = ["markdown", "html", "pdf", "csv", "zip"] as const;
type Format = (typeof FORMATS)[number];

/**
 * The page menu's Export choices. The one this person used last says "Last used"; the order
 * never changes, so the hand still finds each one where it was.
 */
export function ExportMenuItems({
  page,
  onPrint,
}: {
  page: { id: string; kind: string };
  onPrint: () => void;
}) {
  const { user } = useWorkspace();
  const [last] = useState(() => readLastChoice<Format>("export-format", user.id, FORMATS));
  const run = (format: Format, go: () => void) => () => {
    writeLastChoice("export-format", user.id, format);
    go();
  };
  const open = (url: string) => () => window.open(url);
  const hint = (format: Format) => (last === format ? "Last used" : undefined);
  return (
    <>
      <MenuItem
        hint={hint("markdown")}
        onSelect={run("markdown", open(`/api/pages/${page.id}/export?format=markdown`))}
      >
        Markdown
      </MenuItem>
      <MenuItem
        hint={hint("html")}
        onSelect={run("html", open(`/api/pages/${page.id}/export?format=html`))}
      >
        HTML
      </MenuItem>
      <MenuItem hint={hint("pdf")} onSelect={run("pdf", onPrint)}>
        PDF
      </MenuItem>
      {page.kind === "database" ? (
        <MenuItem
          hint={hint("csv")}
          onSelect={run(
            "csv",
            open(`/api/databases/${page.id}/export.csv?tz=${encodeURIComponent(viewerTimezone())}`),
          )}
        >
          CSV
        </MenuItem>
      ) : null}
      <MenuSeparator />
      <MenuItem
        hint={hint("zip")}
        onSelect={run("zip", open(`/api/pages/${page.id}/export?format=markdown&zip=1`))}
      >
        Everything (.zip)
      </MenuItem>
    </>
  );
}
