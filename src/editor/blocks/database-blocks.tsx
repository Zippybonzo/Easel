"use client";

import { Skeleton } from "@/ui/skeleton";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import dynamic from "next/dynamic";

const DatabaseSurface = dynamic(
  () => import("@/database/database-surface").then((m) => m.DatabaseSurface),
  { ssr: false, loading: () => <Skeleton className="h-48 w-full" /> },
);

const props = {
  ...defaultProps,
  databaseId: { default: "" },
  viewId: { default: "" },
  title: { default: "" },
};

export const ChildDatabase = createReactBlockSpec(
  { type: "childDatabase", propSchema: props, content: "none" },
  {
    render: ({ block }) =>
      block.props.databaseId ? (
        <div contentEditable={false} className="my-2">
          <DatabaseSurface
            databaseId={block.props.databaseId}
            initialViewId={block.props.viewId || undefined}
            inline
            ownerBlockId={null}
          />
        </div>
      ) : (
        <div
          contentEditable={false}
          className="rounded-[4px] bg-[var(--bg-hover)] px-3 py-4 text-[14px] text-[var(--text-tertiary)]"
        >
          Creating database…
        </div>
      ),
  },
);

export const LinkedDatabase = createReactBlockSpec(
  { type: "linkedDatabase", propSchema: props, content: "none" },
  {
    render: ({ block }) =>
      block.props.databaseId ? (
        <div contentEditable={false} className="my-2">
          <DatabaseSurface
            databaseId={block.props.databaseId}
            initialViewId={block.props.viewId || undefined}
            inline
            linked
            ownerBlockId={block.id}
          />
        </div>
      ) : (
        <div
          contentEditable={false}
          className="rounded-[4px] bg-[var(--bg-hover)] px-3 py-4 text-[14px] text-[var(--text-tertiary)]"
        >
          Choose a database to link
        </div>
      ),
  },
);

export const ChartBlock = createReactBlockSpec(
  { type: "chart", propSchema: props, content: "none" },
  {
    render: ({ block }) =>
      block.props.databaseId ? (
        <div contentEditable={false} className="my-2">
          <DatabaseSurface
            databaseId={block.props.databaseId}
            initialViewId={block.props.viewId || undefined}
            inline
            linked
            chartOnly
            ownerBlockId={block.id}
          />
        </div>
      ) : (
        <div
          contentEditable={false}
          className="rounded-[4px] bg-[var(--bg-hover)] px-3 py-4 text-[14px] text-[var(--text-tertiary)]"
        >
          Choose a source database for this chart
        </div>
      ),
  },
);

export const FormEmbed = createReactBlockSpec(
  {
    type: "formEmbed",
    propSchema: { ...defaultProps, token: { default: "" }, height: { default: 620 } },
    content: "none",
  },
  {
    render: ({ block }) =>
      block.props.token ? (
        <iframe
          contentEditable={false}
          src={`/f/${block.props.token}?embed=1`}
          title="Form"
          height={block.props.height}
          className="my-2 w-full rounded-[4px] border border-[var(--border)]"
        />
      ) : (
        <div
          contentEditable={false}
          className="rounded-[4px] bg-[var(--bg-hover)] px-3 py-4 text-[14px] text-[var(--text-tertiary)]"
        >
          Choose a form to embed
        </div>
      ),
  },
);
