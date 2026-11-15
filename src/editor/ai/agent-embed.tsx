"use client";

import { useAi } from "@/ai/context";
import { AiMark } from "@/ui/ai";
import { Skeleton } from "@/ui/skeleton";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import dynamic from "next/dynamic";
import { useCallback } from "react";
import { useEaselEditorContext } from "../blocks/editor-context";

/**
 * A custom agent set into a page, for anyone on the page to use. The block only stores which
 * agent; `EmbeddedAgent` (owned by the agents feature, loaded only on pages that have one)
 * draws everything inside. Published and read-only pages show a quiet label, nothing to run.
 */

const EmbeddedAgent = dynamic(
  () => import("@/ui/ai/agents/embedded-agent").then((m) => m.EmbeddedAgent),
  { ssr: false, loading: () => <Skeleton className="h-[72px] w-full rounded-[12px]" /> },
);

function AgentEmbedView({ block, editor }: { block: any; editor: any }) {
  const ai = useAi();
  const { pageId } = useEaselEditorContext();
  const agentId: string = block.props.agentId ?? "";
  const editable = !!editor.isEditable;

  const onPick = useCallback(
    (next: string) => {
      if (!editor.getBlock(block.id)) return;
      editor.updateBlock(block.id, { props: { agentId: next } });
    },
    [editor, block.id],
  );

  if (!ai.can("customAgents") || !pageId)
    return (
      <div className="ai-agent-embed ai-agent-embed--off" contentEditable={false}>
        <AiMark size={15} tone="current" />
        <span>{editable ? "Custom agents aren’t available here" : "Custom agent"}</span>
      </div>
    );

  return (
    <div
      className="ai-agent-embed"
      contentEditable={false}
      data-inline-composer=""
      onMouseDown={(event) => {
        if ((event.target as Element).closest("button, textarea, input, a, [role=listbox]"))
          event.stopPropagation();
      }}
    >
      <EmbeddedAgent
        agentId={agentId || null}
        pageId={pageId}
        editable={editable}
        onPick={onPick}
      />
    </div>
  );
}

export const AgentEmbed = createReactBlockSpec(
  {
    type: "agentEmbed",
    propSchema: { ...defaultProps, agentId: { default: "" } },
    content: "none",
  },
  {
    render: ({ block, editor }) => <AgentEmbedView block={block} editor={editor} />,
  },
);
