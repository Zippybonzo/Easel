"use client";

import { Download, ExternalLink, FileText, Loader2, ZoomIn, ZoomOut } from "@/ui/icons";
import { useEffect, useRef, useState } from "react";
import { startDrag } from "./block-chrome";
import { clampPdfHeight } from "./pdf-size";

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];

let pdfjsModule: Promise<any> | null = null;

// pdfjs-dist is a server external, so its worker file cannot be referenced as a URL asset
// (the server compile rejects it). Loading the worker module directly runs pdf.js in its
// main-thread mode, which pdf.js picks up from globalThis.pdfjsWorker. NEXT_RUNTIME is
// set at compile time on the server, which lets webpack drop this branch there.
function loadPdfjs(): Promise<any> {
  pdfjsModule ??= process.env.NEXT_RUNTIME
    ? Promise.reject(new Error("pdf.js only runs in the browser"))
    : Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs")]).then(
        ([pdfjs, worker]) => {
          (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
          return pdfjs;
        },
      );
  return pdfjsModule;
}

function PdfPage({
  doc,
  number,
  width,
  ratio,
  root,
}: {
  doc: any;
  number: number;
  width: number;
  ratio: number;
  root: HTMLElement | null;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(number <= 2);

  useEffect(() => {
    const node = holder.current;
    if (!node || visible) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
      },
      { root, rootMargin: "400px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [root, visible]);

  useEffect(() => {
    if (!visible || !width || !canvas.current) return;
    let task: any = null;
    let cancelled = false;
    void doc.getPage(number).then((page: any) => {
      if (cancelled || !canvas.current) return;
      const base = page.getViewport({ scale: 1 });
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const viewport = page.getViewport({ scale: (width / base.width) * dpr });
      const target = canvas.current;
      target.width = Math.floor(viewport.width);
      target.height = Math.floor(viewport.height);
      target.style.width = `${width}px`;
      target.style.height = `${Math.floor(viewport.height / dpr)}px`;
      task = page.render({ canvasContext: target.getContext("2d")!, viewport });
      task.promise.catch(() => {});
    });
    return () => {
      cancelled = true;
      task?.cancel?.();
    };
  }, [doc, number, width, visible]);

  return (
    <div
      ref={holder}
      className="easel-pdf-page"
      data-page={number}
      style={{ width, minHeight: Math.round(width * ratio) }}
    >
      <canvas ref={canvas} aria-label={`Page ${number}`} />
    </div>
  );
}

export function PdfViewer({
  url,
  name,
  height,
  editable,
  onHeight,
}: {
  url: string;
  name: string;
  height: number;
  editable: boolean;
  onHeight: (height: number) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<any>(null);
  const [ratio, setRatio] = useState(1.294);
  const [error, setError] = useState(false);
  const [current, setCurrent] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState(0);
  const [liveHeight, setLiveHeight] = useState(height);

  useEffect(() => setLiveHeight(height), [height]);

  useEffect(() => {
    let cancelled = false;
    let loading: any = null;
    setDoc(null);
    setError(false);
    loadPdfjs()
      .then((pdfjs) => {
        loading = pdfjs.getDocument({
          url,
          isEvalSupported: false,
          disableRange: true,
          disableStream: true,
        });
        return loading.promise;
      })
      .then(async (pdf: any) => {
        const first = await pdf.getPage(1);
        const viewport = first.getViewport({ scale: 1 });
        if (cancelled) return;
        setRatio(viewport.height / viewport.width);
        setDoc(pdf);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
      loading?.destroy?.();
    };
  }, [url]);

  useEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setFit(Math.max(120, Math.floor(entry.contentRect.width) - 32));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const pageWidth = Math.round(fit * zoom);
  const pages = doc ? Array.from({ length: doc.numPages as number }, (_, i) => i + 1) : [];

  const onScroll = () => {
    const node = scroller.current;
    if (!node) return;
    const top = node.scrollTop + node.clientHeight / 3;
    let page = 1;
    for (const child of Array.from(node.querySelectorAll<HTMLElement>("[data-page]")))
      if (child.offsetTop <= top) page = Number(child.dataset.page);
    setCurrent(page);
  };

  const step = (direction: 1 | -1) => {
    const index = ZOOMS.indexOf(zoom);
    const next = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, index + direction))]!;
    setZoom(next);
  };

  return (
    <div className="easel-pdf" contentEditable={false} style={{ height: liveHeight }}>
      <div className="easel-pdf-bar">
        <FileText size={14} className="shrink-0 text-[var(--text-tertiary)]" />
        <span className="min-w-0 flex-1 truncate">{name || "PDF"}</span>
        {doc ? (
          <span
            className="shrink-0 text-[12px] tabular-nums text-[var(--text-secondary)]"
            aria-label={`Page ${current} of ${doc.numPages}`}
          >
            {current} / {doc.numPages}
          </span>
        ) : null}
        <button
          type="button"
          className="easel-bar-button"
          aria-label="Zoom out"
          title="Zoom out"
          disabled={zoom <= ZOOMS[0]!}
          onClick={() => step(-1)}
        >
          <ZoomOut size={14} />
        </button>
        <span className="w-9 shrink-0 text-center text-[12px] tabular-nums text-[var(--text-secondary)]">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          className="easel-bar-button"
          aria-label="Zoom in"
          title="Zoom in"
          disabled={zoom >= ZOOMS[ZOOMS.length - 1]!}
          onClick={() => step(1)}
        >
          <ZoomIn size={14} />
        </button>
        <a
          className="easel-bar-button"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Open in a new tab"
          title="Open in a new tab"
        >
          <ExternalLink size={14} />
        </a>
        <a
          className="easel-bar-button"
          href={url}
          download={name || true}
          aria-label="Download PDF"
          title="Download PDF"
        >
          <Download size={14} />
        </a>
      </div>
      <div ref={scroller} className="easel-pdf-scroll easel-scroll" onScroll={onScroll}>
        {error ? (
          <div className="easel-pdf-message flex-wrap justify-center px-4 text-center [text-wrap:pretty]">
            Couldn’t preview this PDF. The file may be damaged or its host may block previews.
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[var(--text-primary)] underline decoration-[var(--text-quaternary)] underline-offset-2"
            >
              Open it in a new tab
            </a>
          </div>
        ) : !doc ? (
          <div className="easel-pdf-message">
            <Loader2 size={16} className="easel-spin text-[var(--text-tertiary)]" />
            Loading PDF…
          </div>
        ) : (
          pages.map((number) => (
            <PdfPage
              key={number}
              doc={doc}
              number={number}
              width={pageWidth}
              ratio={ratio}
              root={scroller.current}
            />
          ))
        )}
      </div>
      {editable ? (
        <div
          className="easel-resize-y"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize PDF"
          onPointerDown={(event) =>
            startDrag(
              event,
              (_dx, dy) => setLiveHeight(clampPdfHeight(height + dy)),
              (_dx, dy) => onHeight(clampPdfHeight(height + dy)),
            )
          }
        />
      ) : null}
    </div>
  );
}
