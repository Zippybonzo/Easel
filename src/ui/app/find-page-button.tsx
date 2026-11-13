"use client";

import { Button } from "@/ui/button";
import { Search } from "@/ui/icons";
import { useShell } from "./shell";

/** On a missing page inside the workspace, the likeliest next step is finding the right one. */
export function FindPageButton() {
  const { openQuickFind } = useShell();
  return (
    <Button variant="primary" onClick={openQuickFind}>
      <Search size={14} />
      Search pages
    </Button>
  );
}
