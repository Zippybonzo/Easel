"use client";

import { FileText } from "@/ui/icons";
import { Skeleton } from "@/ui/skeleton";
import { defaultProps } from "@blocknote/core";
import { ResizableFileBlockWrapper, createReactBlockSpec, useResolveUrl } from "@blocknote/react";
import dynamic from "next/dynamic";

export { clampPdfHeight } from "./pdf-size";

// pdf.js is a server external, so its worker URL can only be resolved in a client-only chunk.
const PdfViewer = dynamic(() => import("./pdf-viewer").then((m) => m.PdfViewer), {
  ssr: false,
  loading: () => <Skeleton className="h-[240px] w-full" />,
});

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
