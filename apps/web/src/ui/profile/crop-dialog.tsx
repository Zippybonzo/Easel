"use client";

import { Button } from "@/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/ui/dialog";
import { useEffect, useMemo, useRef, useState } from "react";

export type CropKind = "avatar" | "banner";

const SHAPE: Record<CropKind, { w: number; h: number; outW: number; outH: number }> = {
  avatar: { w: 280, h: 280, outW: 512, outH: 512 },
  banner: { w: 420, h: 105, outW: 1280, outH: 320 },
};
const MAX_ZOOM = 4;

/**
 * Drag to move, scroll or slide to zoom; "Use this" hands back the visible part as a new
 * picture. Cropping is done in the browser, so the server only ever sees the finished image.
 */
export function CropDialog({
  file,
  kind,
  onCancel,
  onDone,
}: {
  file: File | null;
  kind: CropKind;
  onCancel: () => void;
  onDone: (cropped: File) => void;
}) {
  // On a phone the frame is narrower than usual. The maths below has to use the size actually
  // drawn, or the saved picture isn't the part that was shown.
  const full = SHAPE[kind];
  const fit = typeof window === "undefined" ? 1 : Math.min(1, (window.innerWidth - 48) / full.w);
  const shape = { ...full, w: full.w * fit, h: full.h * fit };
  const url = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  useEffect(() => {
    setNatural(null);
    setZoom(1);
    setPos({ x: 0, y: 0 });
  }, [url]);

  const base = natural ? Math.max(shape.w / natural.w, shape.h / natural.h) : 1;
  const scale = base * zoom;
  const clamp = (p: { x: number; y: number }, s = scale) => {
    if (!natural) return p;
    const mx = Math.max(0, (natural.w * s - shape.w) / 2);
    const my = Math.max(0, (natural.h * s - shape.h) / 2);
    return { x: Math.min(mx, Math.max(-mx, p.x)), y: Math.min(my, Math.max(-my, p.y)) };
  };
  const setZoomTo = (z: number) => {
    const next = Math.min(MAX_ZOOM, Math.max(1, z));
    setZoom(next);
    setPos((p) => clamp(p, base * next));
  };

  const finish = async () => {
    if (!natural || !file) return;
    setBusy(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = shape.outW;
      canvas.height = shape.outH;
      const g = canvas.getContext("2d");
      if (!g) throw new Error("no canvas");
      g.imageSmoothingQuality = "high";
      const sw = shape.w / scale;
      const sh = shape.h / scale;
      const sx = natural.w / 2 - sw / 2 - pos.x / scale;
      const sy = natural.h / 2 - sh / 2 - pos.y / scale;
      g.drawImage(imgRef.current!, sx, sy, sw, sh, 0, 0, shape.outW, shape.outH);
      const as = (type: string) =>
        new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
      const webp = await as("image/webp");
      const blob = webp?.type === "image/webp" ? webp : await as("image/png");
      if (!blob) throw new Error("no blob");
      const ext = blob.type === "image/webp" ? "webp" : "png";
      const name = file.name.replace(/\.[^.]+$/, "") || kind;
      onDone(new File([blob], `${name}.${ext}`, { type: blob.type }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!file} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent maxWidth={500}>
        <DialogHeader title={kind === "avatar" ? "Crop your picture" : "Crop your banner"} />
        <DialogBody>
          <div className="flex flex-col items-center gap-4">
            <div
              className="relative touch-none select-none overflow-hidden bg-[var(--bg-secondary)]"
              style={{
                width: shape.w,
                height: shape.h,
                borderRadius: kind === "avatar" ? 999 : 10,
                cursor: drag.current ? "grabbing" : "grab",
              }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y };
              }}
              onPointerMove={(e) => {
                const d = drag.current;
                if (d) setPos(clamp({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y }));
              }}
              onPointerUp={() => {
                drag.current = null;
              }}
              onPointerCancel={() => {
                drag.current = null;
              }}
              onWheel={(e) => setZoomTo(zoom - e.deltaY / 400)}
            >
              {url ? (
                <img
                  ref={imgRef}
                  src={url}
                  alt=""
                  draggable={false}
                  onLoad={(e) =>
                    setNatural({
                      w: e.currentTarget.naturalWidth,
                      h: e.currentTarget.naturalHeight,
                    })
                  }
                  className="pointer-events-none absolute left-1/2 top-1/2 max-w-none"
                  style={{
                    width: natural ? natural.w * scale : undefined,
                    height: natural ? natural.h * scale : undefined,
                    transform: `translate(calc(-50% + ${pos.x}px), calc(-50% + ${pos.y}px))`,
                    opacity: natural ? 1 : 0,
                  }}
                />
              ) : null}
            </div>
            <label className="flex w-full max-w-[320px] items-center gap-3 text-xs text-[var(--text-secondary)]">
              Zoom
              <input
                type="range"
                min={1}
                max={MAX_ZOOM}
                step={0.01}
                value={zoom}
                onChange={(e) => setZoomTo(Number(e.target.value))}
                className="flex-1"
                aria-label="Zoom"
              />
            </label>
            <p className="text-xs text-[var(--text-tertiary)]">
              Drag to reposition. Animated pictures become still when cropped.
            </p>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="subtle" onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={() => void finish()} loading={busy} disabled={!natural}>
            Use this
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
