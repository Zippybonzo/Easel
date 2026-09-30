"use client";

import { verificationExpiryOptions } from "@/database/properties/verification";
import { apiGet, apiPatch, apiPut } from "@/lib/fetcher";
import { BadgeCheck, BookMarked, LayoutTemplate, Link2, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { useWorkspace } from "../app/providers";
import {
  MenuCheckboxItem,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
} from "../menu";
import { useToast } from "../toast";
import {
  type BacklinksMode,
  VERIFY_CUSTOM_DATE,
  WIKI_CONFIRM,
  refreshPageExtras,
  usePageExtras,
} from "./use-page-extras";
import { unverifyPage, verifyPage } from "./verification";

const MODES: { id: BacklinksMode; label: string }[] = [
  { id: "expanded", label: "Expanded" },
  { id: "popover", label: "Show in popover" },
  { id: "off", label: "Off" },
];

export function PageMenuExtras({
  pageId,
  kind,
  canEdit,
  canShare,
}: {
  pageId: string;
  kind: "page" | "database";
  canEdit: boolean;
  canShare: boolean;
}) {
  const { toast } = useToast();
  const { user } = useWorkspace();
  const { extras } = usePageExtras(pageId);
  const member = user.role !== "guest";
  const [isTemplate, setIsTemplate] = useState(false);
  const templatable = canShare && member && kind === "page";
  useEffect(() => {
    if (!templatable) return;
    apiGet<{ isTemplate: boolean }>(`/api/pages/${pageId}/template`)
      .then((r) => setIsTemplate(r.isTemplate))
      .catch(() => {});
  }, [pageId, templatable]);
  const fail = (error: unknown) =>
    toast(error instanceof Error ? error.message : "Something went wrong");

  return (
    <>
      {canShare && member ? (
        <>
          <MenuSub>
            <MenuSubTrigger icon={<BadgeCheck size={15} />}>
              {extras.verification ? "Re-verify" : "Verify"}
            </MenuSubTrigger>
            <MenuSubContent>
              {verificationExpiryOptions.map((option) => (
                <MenuItem
                  key={option.id}
                  onSelect={() => {
                    if (option.id === "custom") {
                      window.dispatchEvent(new Event(VERIFY_CUSTOM_DATE));
                      return;
                    }
                    verifyPage(pageId, option.id)
                      .then(() => toast("Page verified"))
                      .catch(fail);
                  }}
                >
                  {option.label}
                </MenuItem>
              ))}
            </MenuSubContent>
          </MenuSub>
          {extras.verification ? (
            <MenuItem
              onSelect={() =>
                unverifyPage(pageId)
                  .then(() => toast("Verification removed"))
                  .catch(fail)
              }
            >
              Remove verification
            </MenuItem>
          ) : null}
          {templatable ? (
            <MenuCheckboxItem
              checked={isTemplate}
              icon={<LayoutTemplate size={15} />}
              onCheckedChange={(next) =>
                apiPut(`/api/pages/${pageId}/template`, { isTemplate: next })
                  .then(() => {
                    setIsTemplate(next);
                    toast(next ? "Saved as a workspace template" : "Removed from templates");
                  })
                  .catch(fail)
              }
            >
              Use as template
            </MenuCheckboxItem>
          ) : null}
          {kind === "page" && !extras.wiki ? (
            <MenuItem
              icon={<BookMarked size={15} />}
              onSelect={() => window.dispatchEvent(new Event(WIKI_CONFIRM))}
            >
              Turn into wiki
            </MenuItem>
          ) : null}
        </>
      ) : null}
      {canEdit ? (
        <MenuSub>
          <MenuSubTrigger icon={<SlidersHorizontal size={15} />}>Customize page</MenuSubTrigger>
          <MenuSubContent className="w-[220px]">
            <MenuLabel>
              <Link2 size={13} className="mr-1.5" />
              Backlinks
            </MenuLabel>
            <MenuRadioGroup
              value={extras.backlinksMode}
              onValueChange={(mode) =>
                apiPatch(`/api/pages/${pageId}/backlinks`, { mode })
                  .then(refreshPageExtras)
                  .catch(fail)
              }
            >
              {MODES.map((mode) => (
                <MenuRadioItem key={mode.id} value={mode.id}>
                  {mode.label}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuSubContent>
        </MenuSub>
      ) : null}
      {canShare || canEdit ? <MenuSeparator /> : null}
    </>
  );
}
