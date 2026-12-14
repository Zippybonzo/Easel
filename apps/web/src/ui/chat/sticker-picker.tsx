"use client";

import { stickerToken } from "@/lib/chat/format";
import { apiGet } from "@/lib/fetcher";
import type { Sticker } from "@/lib/stickers";
import { fileSrc } from "@/lib/upload";
import { Search, Sticker as StickerIcon } from "@/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { useEffect, useState } from "react";

/**
 * The composer's sticker picker. Stickers are the workspace's own pictures (Settings → Stickers);
 * picking one sends it straight away as a message of its own, as on Discord.
 */
export function StickerPicker({
  disabled,
  onPick,
}: {
  disabled?: boolean;
  /** Called with the message body to send: a sticker token. */
  onPick: (token: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [stickers, setStickers] = useState<Sticker[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) return;
    setQuery("");
    let stale = false;
    const load = () =>
      apiGet<{ stickers: Sticker[] }>("/api/workspace/stickers")
        .then((r) => {
          if (stale) return;
          setStickers(r.stickers);
          setFailed(false);
        })
        .catch(() => {
          if (!stale) setFailed(true);
        });
    void load();
    window.addEventListener("easel:stickers-changed", load);
    return () => {
      stale = true;
      window.removeEventListener("easel:stickers-changed", load);
    };
  }, [open]);

  const q = query.trim().toLowerCase();
  const shown = (stickers ?? []).filter((s) => !q || s.name.toLowerCase().includes(q));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className="easel-chat-composer-btn"
          aria-label="Send a sticker"
          title="Stickers"
        >
          <StickerIcon size={18} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        side="top"
        className="w-[336px] p-0"
        style={{
          height: stickers && stickers.length === 0 && !failed ? undefined : 380,
          overflow: "hidden",
        }}
      >
        <div className="flex h-full flex-col">
          {stickers && stickers.length > 6 ? (
            <div className="border-b border-[var(--border)] p-2">
              <div className="easel-chat-gif-search">
                <Search size={14} className="shrink-0 text-[var(--text-tertiary)]" />
                <input
                  data-bare
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search stickers"
                  aria-label="Search stickers"
                  className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-tertiary)]"
                />
              </div>
            </div>
          ) : null}
          <div className="easel-scroll min-h-0 flex-1 overflow-y-auto p-2">
            {shown.length ? (
              <div className="easel-chat-sticker-grid">
                {shown.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="easel-chat-sticker-tile"
                    title={s.name}
                    aria-label={s.name}
                    onClick={() => {
                      setOpen(false);
                      onPick(stickerToken(s.fileId));
                    }}
                  >
                    <img
                      src={fileSrc(s.fileId, "thumb")}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      draggable={false}
                    />
                  </button>
                ))}
              </div>
            ) : (
              <div className="easel-chat-gif-empty">
                {failed ? (
                  <p>Couldn’t load stickers</p>
                ) : stickers === null ? null : q ? (
                  <p>No stickers for “{query.trim()}”</p>
                ) : (
                  <>
                    <p className="font-medium text-[var(--text-primary)]">No stickers yet</p>
                    <p>Add some and everyone in the workspace can send them.</p>
                    <button
                      type="button"
                      className="easel-status-chip mt-1"
                      onClick={() => {
                        setOpen(false);
                        window.dispatchEvent(
                          new CustomEvent("easel:open-settings", { detail: "stickers" }),
                        );
                      }}
                    >
                      Add stickers
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
