"use client";

import { useAi } from "@/ai/context";
import { ApiError, apiPost } from "@/lib/fetcher";
import { workspacePath } from "@/lib/paths";
import { useWorkspace } from "@/ui/app/providers";
import { Button } from "@/ui/button";
import { ArrowLeft, Zap } from "@/ui/icons";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { HubHeader, HubList, HubRow, HubSection } from "../hub/kit";
import { AiHubScreen } from "../hub/screen";
import { AiMark } from "../mark";
import { AiThinking } from "../parts";
import { AiPromptBox } from "../prompt-box";
import { AgentEditor } from "./editor";
import { type AgentDraftState, blankAgent, browserTimezone } from "./lib";
import { AGENT_TEMPLATES } from "./templates";

const EXAMPLES = [
  "Every Monday, summarise last week’s meeting notes and list the action items",
  "When a row is added to Bugs, set its priority from what it says",
  "Answer questions about our onboarding docs",
];

/** One question first: what should this agent do? Then the editor, filled in and editable. */
export function NewAgent() {
  const ai = useAi();
  const { workspace } = useWorkspace();
  const params = useSearchParams();
  const template = AGENT_TEMPLATES.find((t) => t.id === params.get("template"));
  const [draft, setDraft] = useState<AgentDraftState | null>(() =>
    template ? template.build() : params.get("blank") ? blankAgent() : null,
  );
  const [value, setValue] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Which request the screen is waiting for; Stop moves it on, so a late answer is ignored. */
  const latest = useRef(0);
  const base = workspacePath(workspace.slug, "ai/agents");

  if (draft) return <AgentEditor agent={null} initial={draft} />;

  if (!ai.canBuild)
    return (
      <div className="mx-auto max-w-[560px] px-4 pt-24 text-[14px] text-[var(--text-secondary)]">
        Only people the workspace admins allow can create agents.{" "}
        <Link className="underline" href={base}>
          Back to agents
        </Link>
      </div>
    );

  const describe = async (text: string) => {
    if (!text.trim() || working) return;
    const mine = ++latest.current;
    setWorking(true);
    setError(null);
    try {
      const res = await apiPost<{
        draft: {
          name: string;
          icon: string;
          description: string;
          instructions: string;
          config: AgentDraftState["config"];
          triggers: AgentDraftState["triggers"];
        };
      }>("/api/ai/agents/draft", { description: text, timezone: browserTimezone() });
      if (latest.current !== mine) return;
      const d = res.draft;
      setDraft({
        ...blankAgent(),
        name: d.name,
        icon: d.icon,
        description: d.description,
        instructions: d.instructions,
        config: d.config,
        triggers: d.triggers,
      });
    } catch (e) {
      if (latest.current !== mine) return;
      setError(
        e instanceof ApiError ? e.message : "That didn’t work. Try again, or start from scratch.",
      );
      setWorking(false);
    }
  };

  return (
    <AiHubScreen width="narrow" nav={false}>
      <Link
        href={base}
        className="easel-hover mt-6 flex h-8 w-fit items-center gap-1 rounded-[6px] pl-1 pr-2 text-[14px] text-[var(--text-secondary)] outline-none hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:shadow-[var(--shadow-focus)]"
      >
        <ArrowLeft size={15} /> Agents
      </Link>
      <HubHeader
        icon={<AiMark size={32} working={working} />}
        title="New agent"
        description="Describe what it should do the way you would to a new teammate. You’ll review and change everything before it is saved."
        className="sm:pt-8"
      />
      <AiPromptBox
        value={value}
        onChange={setValue}
        onSubmit={(v) => void describe(v)}
        working={working}
        onStop={() => {
          latest.current++;
          setWorking(false);
        }}
        placeholder="Every Friday, post a summary of what shipped…"
        autoFocus
        minRows={3}
        maxRows={8}
        aria-label="What should this agent do?"
        submitLabel="Draft agent"
      />
      <div className="mt-3 min-h-[28px]" aria-live="polite">
        {working ? (
          <AiThinking label="Drafting your agent" />
        ) : error ? (
          <p role="alert" className="text-[13px] text-[var(--danger-text)]">
            {error}
          </p>
        ) : null}
      </div>
      {!working ? (
        <>
          <HubSection title="Try one of these" className="mt-6">
            <HubList>
              {EXAMPLES.map((e) => (
                <HubRow
                  key={e}
                  icon={<Zap size={16} />}
                  title={<span className="block whitespace-normal">{e}</span>}
                  onClick={() => setValue(e)}
                />
              ))}
            </HubList>
          </HubSection>
          <div className="mt-8">
            <Button variant="subtle" onClick={() => setDraft(blankAgent())}>
              Start from scratch
            </Button>
          </div>
        </>
      ) : null}
    </AiHubScreen>
  );
}
