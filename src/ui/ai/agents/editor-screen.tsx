"use client";

import { ApiError, apiGet } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";
import { Skeleton } from "@/ui/skeleton";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AgentEditor } from "./editor";
import type { AgentDTO } from "./lib";

/** Loads one agent and opens the editor on it. */
export function AgentEditorScreen({ agentId }: { agentId: string }) {
  const { workspace } = useWorkspace();
  const [agent, setAgent] = useState<AgentDTO | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError(null);
    apiGet<{ agent: AgentDTO }>(`/api/ai/agents/${agentId}`)
      .then((r) => live && setAgent(r.agent))
      .catch(
        (e) =>
          live &&
          setError({
            status: e instanceof ApiError ? e.status : 0,
            message: e instanceof ApiError ? e.message : "Couldn’t load this agent.",
          }),
      );
    return () => {
      live = false;
    };
  }, [agentId, attempt]);

  if (error)
    return (
      <EmptyState
        title={error.status === 404 ? "This agent isn’t here" : "Couldn’t open this agent"}
        description={
          error.status === 404
            ? "It may have been archived, or it is private to someone else."
            : error.message
        }
        action={
          error.status === 404 ? (
            <Button asChild>
              <Link href={workspacePath(workspace.slug, "ai/agents")}>Back to agents</Link>
            </Button>
          ) : (
            <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
          )
        }
      />
    );
  if (!agent)
    return (
      <div className="mx-auto max-w-[1240px] px-4 pt-8 sm:px-8" aria-busy>
        <Skeleton className="mb-6 h-12 w-1/2" radius={10} />
        <Skeleton className="h-[320px]" radius={12} />
      </div>
    );
  return <AgentEditor key={agent.id} agent={agent} />;
}
