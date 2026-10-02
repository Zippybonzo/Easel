"use client";

import { cn } from "@/lib/cn";
import {
  type DatabaseTemplate,
  defaultFeatures,
  templateFeatures,
  toggleFeature,
} from "@/templates/databases";
import { ArrowLeft, Loader2 } from "@/ui/icons";
import { useRef, useState } from "react";
import { Button } from "../button";
import { Icon } from "../icon";
import { Tooltip } from "../tooltip";
import { TemplatePreview } from "./template-preview";

function FeatureChip({
  label,
  icon,
  description,
  on,
  onToggle,
}: {
  label: string;
  icon: string;
  description: string;
  on: boolean;
  onToggle: () => void;
}) {
  return (
    <Tooltip label={description} side="bottom">
      <button
        type="button"
        aria-pressed={on}
        onClick={onToggle}
        className={cn(
          "inline-flex h-8 select-none items-center gap-1.5 rounded-full px-3 text-[14px] font-medium outline-none",
          "transition-[color,background-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100",
          "focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-primary)]",
          on
            ? "text-[var(--accent)] shadow-[inset_0_0_0_1px_var(--accent)] hover:bg-[var(--accent-bg)]"
            : "text-[var(--text-secondary)] shadow-[inset_0_0_0_1px_var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
        )}
      >
        <Icon
          name={icon}
          glyph="line"
          size={15}
          className={cn(
            "shrink-0 transition-colors duration-150",
            on ? "text-[var(--accent)]" : "text-[var(--text-tertiary)]",
          )}
        />
        {label}
      </button>
    </Tooltip>
  );
}

export function TemplateCustomizer({
  template,
  onBack,
  onContinue,
  busy,
}: {
  template: DatabaseTemplate;
  onBack: () => void;
  onContinue: (features: string[]) => void;
  busy?: boolean;
}) {
  const [features, setFeatures] = useState(() => defaultFeatures(template));
  const [flash, setFlash] = useState<{ names: string[]; stamp: number } | null>(null);
  const stamp = useRef(0);
  const all = templateFeatures(template);
  const groups = template.sources
    .map((source) => ({
      key: source.key,
      title: source.title,
      features: all.filter((f) => (f.source ?? template.sources[0].key) === source.key),
    }))
    .filter((group) => group.features.length);

  const toggle = (id: string) => {
    const next = toggleFeature(template, features, id);
    const added = next.filter((f) => !features.includes(f));
    setFeatures(next);
    if (added.length) {
      stamp.current += 1;
      setFlash({
        names: all
          .filter((f) => added.includes(f.id))
          .flatMap((f) => f.properties.map((p) => p.name)),
        stamp: stamp.current,
      });
    }
  };

  const continueButton = (
    <Button
      variant="primary"
      size="lg"
      className="w-full"
      disabled={busy}
      onClick={() => onContinue(features)}
    >
      {busy ? <Loader2 size={15} className="animate-spin" /> : null}
      {busy ? "Creating…" : "Continue"}
    </Button>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row" data-testid="template-customizer">
      <aside className="flex max-h-[46%] shrink-0 flex-col border-b border-[var(--border)] md:max-h-none md:w-[340px] md:border-b-0 md:border-r">
        <div className="shrink-0 px-4 pt-3 sm:px-6 sm:pt-4">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to templates"
            className="easel-hover -ml-1.5 flex h-8 w-8 items-center justify-center rounded-[8px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft size={18} />
          </button>
          <h2 className="mt-3 text-[22px] font-semibold leading-[28px] tracking-[-0.01em] sm:mt-5">
            Customize {template.name}
          </h2>
          <p className="mt-1 text-[14px] leading-[20px] text-[var(--text-secondary)]">
            Select features to turn on or off
          </p>
        </div>
        <div className="easel-scroll flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4 pt-4 sm:px-6 sm:pt-5">
          {groups.map((group) => (
            <div
              key={group.key}
              role="group"
              aria-label={groups.length > 1 ? `${group.title} features` : "Features"}
            >
              {groups.length > 1 ? (
                <div className="mb-2 text-[12px] font-medium text-[var(--text-tertiary)]">
                  {group.title}
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {group.features.map((f) => (
                  <FeatureChip
                    key={f.id}
                    label={f.label}
                    icon={f.icon}
                    description={f.description}
                    on={features.includes(f.id)}
                    onToggle={() => toggle(f.id)}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="hidden shrink-0 px-6 pb-6 pt-3 md:block">{continueButton}</div>
      </aside>
      <section
        aria-label={`Preview of ${template.name}`}
        className="relative min-h-0 flex-1 overflow-hidden bg-[var(--bg-sidebar)] pl-4 pt-4 sm:pl-8 sm:pt-8"
      >
        <div className="easel-scroll h-full overflow-y-auto overflow-x-hidden rounded-tl-[12px] bg-[var(--bg-primary)] shadow-[inset_0_0_0_1px_var(--border),var(--shadow-card)]">
          <TemplatePreview template={template} features={features} flash={flash} />
        </div>
      </section>
      <div className="shrink-0 border-t border-[var(--border)] p-3 md:hidden">{continueButton}</div>
    </div>
  );
}

export default TemplateCustomizer;
