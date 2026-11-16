"use client";

import { cn } from "@/lib/cn";
import { apiPost } from "@/lib/fetcher";
import type { DatabaseTemplate } from "@/templates/databases";
import { ArrowLeft } from "@/ui/icons";
import { useEffect, useRef, useState } from "react";
import { AiMark } from "../ai/mark";
import { AiPromptBox } from "../ai/prompt-box";
import { Button, iconButtonClass } from "../button";
import { Tooltip } from "../tooltip";
import { TemplatePreview } from "./template-preview";

/**
 * “Describe your database”. A sentence becomes a draft that renders in the same live preview as
 * a template; a further sentence changes the draft; “Create database” builds it with the same
 * code that builds a template. The draft is only ever a spec: nothing exists until it is created.
 */

const PLACEHOLDER =
  "Track our podcast episodes: guest, recording date, status, show notes link, and which season";

const STARTERS = [
  "Track job applications with company, role, stage and next step",
  "Plan content: topic, channel, owner, publish date and status",
  "Keep a reading list with author, genre, rating and notes",
];

const CHANGES = ["Add a priority", "No example rows", "Show it as a board"];

const NO_FEATURES: string[] = [];

export default function DescribeDatabase({
  onBack,
  onCreate,
  busy,
}: {
  onBack: () => void;
  onCreate: (template: DatabaseTemplate) => void;
  busy?: boolean;
}) {
  const [text, setText] = useState("");
  const [draft, setDraft] = useState<DatabaseTemplate | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A newer request, or leaving the screen, makes an older answer irrelevant.
  const current = useRef(0);
  useEffect(
    () => () => {
      current.current += 1;
    },
    [],
  );

  const submit = async (request: string) => {
    if (working || !request.trim()) return;
    const mine = ++current.current;
    setWorking(true);
    setError(null);
    try {
      const res = await apiPost<{ template: DatabaseTemplate }>("/api/ai/database-draft", {
        description: request,
        ...(draft ? { previous: draft } : {}),
      });
      if (mine !== current.current) return;
      setDraft(res.template);
      setText("");
    } catch (e) {
      if (mine !== current.current) return;
      setError((e as Error).message || "Couldn’t draft that. Try again.");
    } finally {
      if (mine === current.current) setWorking(false);
    }
  };

  const suggestions = draft ? CHANGES : STARTERS;

  const createButton = (
    <Button
      variant="primary"
      size="lg"
      className="w-full"
      disabled={!draft || working}
      loading={busy}
      onClick={() => draft && onCreate(draft)}
    >
      {busy ? "Creating…" : "Create database"}
    </Button>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row" data-testid="describe-database">
      <aside className="flex max-h-[56%] shrink-0 flex-col border-b border-[var(--border)] md:max-h-none md:w-[340px] md:border-b-0 md:border-r">
        <div className="shrink-0 px-4 pt-3 sm:px-6 sm:pt-4">
          <Tooltip label="Back to templates" side="bottom" align="start">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to templates"
              className={cn(iconButtonClass, "-ml-1.5 text-[var(--text-secondary)]")}
            >
              <ArrowLeft size={16} />
            </button>
          </Tooltip>
          <h2 className="mt-3 flex items-center gap-2 text-[22px] font-semibold leading-[28px] tracking-[-0.01em] [text-wrap:balance] sm:mt-5">
            <AiMark size={20} working={working} />
            Describe your database
          </h2>
          <p className="mt-1 text-[14px] leading-[20px] text-[var(--text-secondary)]">
            {draft
              ? "Happy with it? Create it. Or describe a change and the draft is redone."
              : "Say what you want to track. You’ll see a draft here before anything is created."}
          </p>
        </div>
        <div className="easel-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4 pt-4 sm:px-6">
          <AiPromptBox
            flat
            autoFocus
            minRows={draft ? 2 : 4}
            maxRows={8}
            value={text}
            onChange={setText}
            onSubmit={(value) => void submit(value)}
            working={working}
            disabled={busy}
            placeholder={draft ? "Describe a change, like “add a priority”" : PLACEHOLDER}
            aria-label={draft ? "Describe a change" : "Describe your database"}
            submitLabel={draft ? "Change draft" : "Draft database"}
          />
          <div aria-live="polite" className="min-h-[20px] text-[13px] leading-[20px]">
            {working ? (
              <span className="ai-shimmer">{draft ? "Redrafting…" : "Drafting…"}</span>
            ) : error ? (
              <span className="text-[var(--danger)]">{error}</span>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Suggestions">
            {suggestions.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                disabled={working || busy}
                onClick={() => (draft ? void submit(suggestion) : setText(suggestion))}
                className={cn(
                  "easel-press inline-flex min-h-8 select-none items-center rounded-[6px] px-3 py-1 text-left text-[14px] leading-[20px] outline-none",
                  "text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
                  "focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:pointer-events-none disabled:opacity-40",
                )}
              >
                {suggestion}
              </button>
            ))}
          </div>
        </div>
        <div className="hidden shrink-0 px-6 pb-6 pt-3 md:block">{createButton}</div>
      </aside>
      <section
        aria-label="Preview of the draft"
        className="relative min-h-0 flex-1 overflow-hidden bg-[var(--bg-sidebar)] pl-4 pt-4 sm:pl-8 sm:pt-8"
      >
        <div
          className={cn(
            "easel-scroll h-full overflow-y-auto overflow-x-hidden rounded-tl-[8px] bg-[var(--bg-primary)] shadow-[inset_0_0_0_1px_var(--border),var(--shadow-card)] transition-opacity",
            working && draft && "opacity-60",
          )}
        >
          {draft ? (
            <TemplatePreview template={draft} features={NO_FEATURES} />
          ) : (
            <div className="flex h-full min-h-[200px] flex-col items-center justify-center gap-3 px-8 text-center">
              <AiMark size={28} working={working} />
              <p className="max-w-[320px] text-[14px] leading-[20px] text-[var(--text-secondary)]">
                {working
                  ? "Drafting your database…"
                  : "Your draft appears here, with its columns, a first view and a few example rows."}
              </p>
            </div>
          )}
        </div>
      </section>
      <div className="shrink-0 border-t border-[var(--border)] p-3 md:hidden">{createButton}</div>
    </div>
  );
}
