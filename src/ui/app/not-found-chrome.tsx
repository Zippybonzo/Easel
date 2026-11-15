"use client";

import { Button } from "@/ui/button";
import { LayoutGrid } from "@/ui/icons";
import { usePathname } from "next/navigation";
import { PageChrome } from "./shell";
import { openTeamspaceBrowser } from "./teamspace-dialogs";

/**
 * The top bar on a screen that couldn't show what was asked for: it says where you are ("Page
 * not found") instead of standing empty, and its one crumb is this address.
 */
export function NotFoundChrome({ title }: { title: string }) {
  const pathname = usePathname();
  return <PageChrome breadcrumbs={[{ id: "not-found", title, href: pathname }]} meta={null} />;
}

/** On a teamspace you can't open, the useful next step is the list of ones you can. */
export function BrowseTeamspacesButton() {
  return (
    <Button variant="primary" onClick={openTeamspaceBrowser}>
      <LayoutGrid size={14} />
      Browse teamspaces
    </Button>
  );
}
