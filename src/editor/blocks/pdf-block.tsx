"use client";

import { Download, ExternalLink, FileText, Loader2, ZoomIn, ZoomOut } from "@/ui/icons";
import { defaultProps } from "@blocknote/core";
import { ResizableFileBlockWrapper, createReactBlockSpec, useResolveUrl } from "@blocknote/react";
import { useEffect, useRef, useState } from "react";
import { startDrag } from "./block-chrome";

const MIN_HEIGHT = 240;
const MAX_HEIGHT = 1600;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];

let pdfjsModule: Promise<any> | null = null;

function loadPdfjs(): Promise<any> {
  pdfjsModule ??= import("pdfjs-dist").then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/build/pdf.worker.min.mjs",
      import.meta.url,
    ).toString();
    return pdfjs;
  });
  return pdfjsModule;
}

export const clampPdfHeight = (value: number) =>
  Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, value)));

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

function PdfViewer({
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
          <span className="shrink-0 tabular-nums text-[var(--text-tertiary)]">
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
        <span className="w-9 shrink-0 text-center tabular-nums text-[var(--text-tertiary)]">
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
          aria-label="Download"
          title="Download"
        >
          <Download size={14} />
        </a>
      </div>
      <div ref={scroller} className="easel-pdf-scroll easel-scroll" onScroll={onScroll}>
        {error ? (
          <div className="easel-pdf-message">
            This PDF can't be previewed here.{" "}
            <a href={url} target="_blank" rel="noopener noreferrer">
              Open it in a new tab
            </a>
          </div>
        ) : !doc ? (
          <div className="easel-pdf-message">
            <Loader2 size={16} className="animate-spin" />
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

function PdfPreview({ block, editor }: { block: any; editor: any }) {
  const resolved = useResolveUrl(block.props.url);
  const url = resolved.loadingState === "loading" ? block.props.url : resolved.downloadUrl;
  return (
    <PdfViewer
      url={url}
      name={block.props.name}
      height={block.props.height}
      editable={editor.isEditable}
      onHeight={(height) => editor.updateBlock(block, { props: { height } })}
    />
  );
}

export const Pdf = createReactBlockSpec(
  {
    type: "pdf",
    propSchema: {
      backgroundColor: defaultProps.backgroundColor,
      textAlignment: defaultProps.textAlignment,
      name: { default: "" },
      url: { default: "" },
      caption: { default: "" },
      showPreview: { default: true },
      previewWidth: { default: undefined, type: "number" },
      height: { default: 640 },
    },
    content: "none",
  },
  {
    meta: { fileBlockAccept: ["application/pdf"] },
    parse: (element) => {
      if (element.tagName === "EMBED" || element.tagName === "OBJECT") {
        const src = element.getAttribute("src") ?? element.getAttribute("data") ?? "";
        if (/\.pdf($|[?#])/i.test(src) || element.getAttribute("type") === "application/pdf")
          return { url: src };
      }
      return undefined;
    },
    render: (props) => (
      <ResizableFileBlockWrapper
        {...(props as any)}
        buttonIcon={<FileText size={22} strokeWidth={1.5} />}
      >
        <PdfPreview block={props.block} editor={props.editor} />
      </ResizableFileBlockWrapper>
    ),
    toExternalHTML: ({ block }) =>
      block.props.url ? (
        <p>
          <a href={block.props.url}>{block.props.name || "PDF"}</a>
        </p>
      ) : (
        <p>PDF</p>
      ),
  },
);
