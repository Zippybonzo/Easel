"use client";

import { apiPost } from "@/lib/fetcher";
import { BookMarked } from "@/ui/icons";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "../button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "../dialog";
import { useToast } from "../toast";
import { type BacklinkItem, PageBacklinks } from "./page-backlinks";
import {
  PAGE_EXTRAS_REFRESH,
  type PageExtras as PageExtrasValue,
  VERIFY_CUSTOM_DATE,
  WIKI_CONFIRM,
  usePageExtras,
} from "./use-page-extras";
import { CustomDateDialog, VerificationBadge, verifyPage } from "./verification";

export function PageExtras({
  pageId,
  backlinks,
  badges = true,
  seed,
}: {
  pageId: string;
  backlinks: BacklinkItem[];
  badges?: boolean;
  seed?: PageExtrasValue | null;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { extras } = usePageExtras(pageId, seed ? { pageId, extras: seed } : undefined);
  const [customOpen, setCustomOpen] = useState(false);
  const [wikiOpen, setWikiOpen] = useState(false);
  const [converting, setConverting] = useState(false);

  useEffect(() => {
    const openCustom = () => setCustomOpen(true);
    const openWiki = () => setWikiOpen(true);
    window.addEventListener(VERIFY_CUSTOM_DATE, openCustom);
    window.addEventListener(WIKI_CONFIRM, openWiki);
    return () => {
      window.removeEventListener(VERIFY_CUSTOM_DATE, openCustom);
      window.removeEventListener(WIKI_CONFIRM, openWiki);
    };
  }, []);

  const convert = async () => {
    setConverting(true);
    try {
      await apiPost(`/api/pages/${pageId}/wiki`);
      window.dispatchEvent(new Event(PAGE_EXTRAS_REFRESH));
      setWikiOpen(false);
      toast("Turned into a wiki");
      router.refresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn’t turn this page into a wiki", {
        tone: "error",
      });
    } finally {
      setConverting(false);
    }
  };

  return (
    <>
      {badges && (extras.wiki || extras.verification) ? (
        <div className="mb-2 flex min-w-0 flex-wrap items-center gap-2">
          {extras.wiki ? (
            <span className="inline-flex h-6 items-center gap-1 rounded-[4px] bg-[var(--bg-hover)] px-2 text-[12px] font-medium text-[var(--text-secondary)]">
              <BookMarked size={14} aria-hidden className="shrink-0" />
              Wiki
            </span>
          ) : null}
          {extras.verification ? (
            <VerificationBadge
              pageId={pageId}
              verification={extras.verification}
              canVerify={extras.canVerify}
              onCustomDate={() => setCustomOpen(true)}
            />
          ) : null}
        </div>
      ) : null}
      <PageBacklinks links={backlinks} mode={extras.backlinksMode} />
      <CustomDateDialog
        open={customOpen}
        onOpenChange={setCustomOpen}
        onPick={async (date) => {
          try {
            await verifyPage(pageId, "custom", date);
            toast("Page verified");
          } catch (error) {
            toast(error instanceof Error ? error.message : "Couldn’t verify the page", {
              tone: "error",
            });
          }
        }}
      />
      <Dialog open={wikiOpen} onOpenChange={setWikiOpen}>
        <DialogContent maxWidth={420}>
          <DialogHeader
            title="Turn into wiki"
            description="This page becomes a database. Its sub-pages become rows with Owner, Verification and Tags properties."
          />
          <DialogBody>
            <p className="text-[14px] text-[var(--text-secondary)]">
              Who can see each page stays the same. You can add more properties and views
              afterwards.
            </p>
          </DialogBody>
          <DialogFooter>
            <Button variant="subtle" onClick={() => setWikiOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={converting} onClick={convert}>
              Turn into wiki
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
