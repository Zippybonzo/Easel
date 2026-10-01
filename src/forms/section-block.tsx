"use client";

import { Button } from "@/ui/button";
import { Input, Select } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { CornerDownRight, Plus, Settings2, SplitSquareVertical, Trash2 } from "lucide-react";
import {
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
        <div className="my-4 rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-secondary)] p-3">
          <div className="mb-1 flex items-center gap-2">
            <span
              contentEditable={false}
              className="flex items-center gap-1.5 text-[12px] font-medium uppercase tracking-wide text-[var(--text-tertiary)]"
            >
              <SplitSquareVertical size={13} />
              Section {position} of {sections.length}
            </span>
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  contentEditable={false}
                  className="ml-auto flex h-6 items-center gap-1 rounded-[4px] px-1.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  aria-label="Section settings"
                >
                  <Settings2 size={14} />
                  {routing.rules.length
                    ? `${routing.rules.length} rule${routing.rules.length === 1 ? "" : "s"}`
                    : null}
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-[320px] p-3">
                <div className="flex flex-col gap-2">
                  <Input
                    placeholder="Description"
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
          <div ref={contentRef} className="text-[18px] font-semibold" />
          {block.props.description ? (
            <p contentEditable={false} className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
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
      className="mt-2 flex flex-col gap-0.5 border-t border-[var(--border)] pt-2 text-[12px] text-[var(--text-secondary)]"
    >
      {routing.rules.map((rule, i) => (
        <RuleSummary
          key={`${rule.questionId}-${i}`}
          rule={rule}
          questions={questions}
          sections={sections}
        />
      ))}
      <span className="flex items-center gap-1">
        <CornerDownRight size={12} className="shrink-0 text-[var(--text-tertiary)]" />
        Otherwise {targetLabel(routing.fallback, sections)}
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
    <span className="flex items-center gap-1">
      <CornerDownRight size={12} className="shrink-0 text-[var(--text-tertiary)]" />
      If “{label}” {operatorLabel(rule.operator)}
      {operatorNeedsValue(rule.operator) ? ` “${ruleValueLabel(rule.value, property)}”` : ""},{" "}
      {targetLabel(rule.target, sections)}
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
    <div className="flex flex-col gap-2 border-t border-[var(--border)] pt-2">
      <div className="text-[12px] font-medium">After this section</div>

      {routing.rules.map((rule, i) => (
        <div
          key={`${rule.questionId}-${i}`}
          className="flex flex-col gap-1 rounded-[4px] bg-[var(--bg-secondary)] p-1.5"
        >
          <div className="flex items-center gap-1">
            <span className="text-[12px] text-[var(--text-secondary)]">If</span>
            <Select
              value={rule.questionId}
              onValueChange={(questionId) => setRule(i, { questionId })}
              placeholder="Question"
              options={questions.map((q) => ({ value: q.id, label: q.label }))}
            />
            <button
              type="button"
              aria-label="Remove rule"
              className="ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"
              onClick={() =>
                onChange({ ...routing, rules: routing.rules.filter((_, index) => index !== i) })
              }
            >
              <Trash2 size={13} />
            </button>
          </div>
          <div className="flex gap-1">
            <Select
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
        <Plus size={13} /> Add a rule
      </Button>

      <label className="text-[12px] text-[var(--text-secondary)]">
        Otherwise
        <Select
          className="mt-1"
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
