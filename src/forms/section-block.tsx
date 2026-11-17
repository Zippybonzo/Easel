"use client";

import { cn } from "@/lib/cn";
import { Button, iconButtonSmClass } from "@/ui/button";
import { CornerDownRight, Plus, Settings2, SplitSquareVertical, Trash2 } from "@/ui/icons";
import { Input, Select } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Tooltip } from "@/ui/tooltip";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import {
  PANEL_LABEL_CLASS,
  PANEL_SELECT_BOX,
  PANEL_SELECT_CLASS,
  RULE_OPERATORS,
  RuleValueInput,
  operatorLabel,
  operatorNeedsValue,
  ruleValueLabel,
  usePropertyForQuestion,
} from "./rule-editor";
import { type FormQuestionRef, useFormSchema } from "./schema-context";
import { type RouteRule, type RouteTarget, type SectionRouting, parseRouting } from "./sections";

export const newSectionBlock = (title: string) => ({
  type: "section",
  props: { description: "", routing: "" },
  content: [{ type: "text", text: title, styles: {} }],
});

export function ensureOpeningSection(editor: any) {
  const doc = editor.document as any[];
  if (!doc.length || doc.some((block) => block.type === "section")) return;
  editor.insertBlocks([newSectionBlock("Section 1")], doc[0], "before");
}

export const SectionBlock = createReactBlockSpec(
  {
    type: "section",
    propSchema: {
      ...defaultProps,
      description: { default: "" },
      routing: { default: "" },
    },
    content: "inline",
  },
  {
    render: ({ block, editor, contentRef }) => {
      const { questions, sections } = useFormSchema();
      const routing = parseRouting(block.props.routing);
      const index = sections.findIndex((s) => s.id === block.id);
      const position = index < 0 ? sections.length : index + 1;

      const setRouting = (next: SectionRouting) =>
        editor.updateBlock(block, { props: { routing: JSON.stringify(next) } } as any);

      const askable = questions.filter((q) => index < 0 || q.sectionIndex <= index);
      const targets = sections.filter((s) => s.id !== block.id);

      return (
        <div className="my-4 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-secondary)] px-4 py-3">
          <div className="mb-1 flex min-h-6 items-center gap-2" contentEditable={false}>
            <span className="flex items-center gap-1.5 text-[12px] font-medium tabular-nums text-[var(--text-tertiary)]">
              <SplitSquareVertical size={14} className="shrink-0" aria-hidden />
              Section {position} of {sections.length}
            </span>
            <Popover>
              <Tooltip label="Section settings">
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="easel-hover ml-auto flex h-6 min-w-6 items-center justify-center gap-1 rounded-[6px] px-1 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] data-[state=open]:bg-[var(--bg-hover)]"
                    aria-label={
                      routing.rules.length
                        ? `Section settings, ${routing.rules.length} rule${routing.rules.length === 1 ? "" : "s"}`
                        : "Section settings"
                    }
                  >
                    <Settings2 size={14} aria-hidden />
                    {routing.rules.length ? (
                      <span className="pr-0.5 tabular-nums">
                        {routing.rules.length} rule{routing.rules.length === 1 ? "" : "s"}
                      </span>
                    ) : null}
                  </button>
                </PopoverTrigger>
              </Tooltip>
              <PopoverContent align="end" className="w-[320px] p-3">
                <div className="flex flex-col gap-2">
                  <Input
                    placeholder="Description"
                    aria-label="Section description"
                    defaultValue={block.props.description}
                    onBlur={(e) =>
                      editor.updateBlock(block, {
                        props: { description: e.target.value },
                      } as any)
                    }
                  />
                  <RoutingEditor
                    routing={routing}
                    questions={askable}
                    targets={targets}
                    onChange={setRouting}
                  />
                </div>
              </PopoverContent>
            </Popover>
          </div>
          <div
            ref={contentRef}
            className="text-[18px] font-semibold leading-[24px] tracking-[-0.01em]"
          />
          {block.props.description ? (
            <p
              contentEditable={false}
              className="mt-1 whitespace-pre-wrap text-[14px] leading-[20px] text-[var(--text-secondary)] [overflow-wrap:anywhere]"
            >
              {block.props.description}
            </p>
          ) : null}
          <RoutingSummary
            routing={routing}
            questions={askable}
            sections={sections}
            position={position}
          />
        </div>
      );
    },
  },
);

function targetLabel(
  target: RouteTarget,
  sections: { id: string; title: string; index: number }[],
): string {
  if (target === "submit") return "submit the form";
  if (target === "next" || !target) return "continue to the next section";
  const section = sections.find((s) => s.id === target);
  return section
    ? `go to “${section.title || `Section ${section.index + 1}`}”`
    : "continue to the next section";
}

function RoutingSummary({
  routing,
  questions,
  sections,
  position,
}: {
  routing: SectionRouting;
  questions: FormQuestionRef[];
  sections: { id: string; title: string; index: number }[];
  position: number;
}) {
  if (!routing.rules.length && (routing.fallback === "next" || !routing.fallback)) return null;
  return (
    <div
      contentEditable={false}
      className="mt-3 flex flex-col gap-1 border-t border-[var(--border)] pt-2 text-[12px] leading-[16px] text-[var(--text-secondary)]"
    >
      {routing.rules.map((rule, i) => (
        <RuleSummary
          key={`${rule.questionId}-${i}`}
          rule={rule}
          questions={questions}
          sections={sections}
        />
      ))}
      <span className="flex items-start gap-1.5">
        <CornerDownRight size={14} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          Otherwise {targetLabel(routing.fallback, sections)}
        </span>
      </span>
    </div>
  );
}

function RuleSummary({
  rule,
  questions,
  sections,
}: {
  rule: RouteRule;
  questions: FormQuestionRef[];
  sections: { id: string; title: string; index: number }[];
}) {
  const property = usePropertyForQuestion(rule.questionId);
  const label = questions.find((q) => q.id === rule.questionId)?.label ?? "a deleted question";
  return (
    <span className="flex items-start gap-1.5">
      <CornerDownRight size={14} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        If “{label}” {operatorLabel(rule.operator)}
        {operatorNeedsValue(rule.operator) ? ` “${ruleValueLabel(rule.value, property)}”` : ""},{" "}
        {targetLabel(rule.target, sections)}
      </span>
    </span>
  );
}

function RoutingEditor({
  routing,
  questions,
  targets,
  onChange,
}: {
  routing: SectionRouting;
  questions: FormQuestionRef[];
  targets: { id: string; title: string; index: number }[];
  onChange: (routing: SectionRouting) => void;
}) {
  const targetOptions = [
    { value: "next", label: "Continue to the next section" },
    { value: "submit", label: "Submit the form" },
    ...targets.map((s) => ({
      value: s.id,
      label: `Go to “${s.title || `Section ${s.index + 1}`}”`,
    })),
  ];

  const setRule = (i: number, patch: Partial<RouteRule>) =>
    onChange({
      ...routing,
      rules: routing.rules.map((rule, index) => (index === i ? { ...rule, ...patch } : rule)),
    });

  return (
    <div className="mt-1 flex flex-col gap-2 border-t border-[var(--border)] pt-3">
      <div className={PANEL_LABEL_CLASS}>After this section</div>

      {routing.rules.map((rule, i) => (
        <div
          key={`${rule.questionId}-${i}`}
          className="flex flex-col gap-1.5 rounded-[6px] bg-[var(--bg-secondary)] p-2"
        >
          <div className="flex items-center gap-2">
            <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">If</span>
            <Select
              className={`${PANEL_SELECT_BOX} min-w-0 flex-1`}
              value={rule.questionId}
              onValueChange={(questionId) => setRule(i, { questionId })}
              placeholder="Question"
              options={questions.map((q) => ({ value: q.id, label: q.label }))}
            />
            <Tooltip label="Remove rule">
              <button
                type="button"
                aria-label="Remove rule"
                className={cn(
                  iconButtonSmClass,
                  "text-[var(--text-tertiary)] hover:text-[var(--danger)]",
                )}
                onClick={() =>
                  onChange({ ...routing, rules: routing.rules.filter((_, index) => index !== i) })
                }
              >
                <Trash2 size={14} aria-hidden />
              </button>
            </Tooltip>
          </div>
          <div className="flex gap-2">
            <Select
              className={`${PANEL_SELECT_BOX} shrink-0`}
              value={rule.operator}
              onValueChange={(operator) => setRule(i, { operator })}
              options={RULE_OPERATORS}
            />
            {operatorNeedsValue(rule.operator) ? (
              <RuleValueInput
                questionId={rule.questionId}
                value={rule.value}
                onChange={(value) => setRule(i, { value })}
              />
            ) : null}
          </div>
          <Select
            className={PANEL_SELECT_CLASS}
            value={rule.target}
            onValueChange={(target) => setRule(i, { target })}
            options={targetOptions}
          />
        </div>
      ))}

      <Button
        size="sm"
        variant="outline"
        disabled={!questions.length}
        onClick={() =>
          onChange({
            ...routing,
            rules: [
              ...routing.rules,
              {
                questionId: questions[0]?.id ?? "",
                operator: "is",
                value: "",
                target: "submit",
              },
            ],
          })
        }
      >
        <Plus size={14} aria-hidden /> Add a rule
      </Button>

      <label className={`${PANEL_LABEL_CLASS} flex flex-col gap-1.5`}>
        Otherwise
        <Select
          className={`${PANEL_SELECT_CLASS} font-normal text-[var(--text-primary)]`}
          value={routing.fallback}
          onValueChange={(fallback) => onChange({ ...routing, fallback })}
          options={targetOptions}
        />
      </label>
      {!questions.length ? (
        <p className="text-[12px] text-[var(--text-tertiary)]">
          Add a question before this section to route on its answer.
        </p>
      ) : null}
    </div>
  );
}
