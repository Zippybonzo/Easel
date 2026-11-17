"use client";

import { propertyIcons } from "@/database/ui/layout-meta";
import { cn } from "@/lib/cn";
import { iconButtonSmClass } from "@/ui/button";
import { Icon } from "@/ui/icon";
import { Settings2 } from "@/ui/icons";
import { Input, Select, Switch } from "@/ui/inputs";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/popover";
import { Tooltip } from "@/ui/tooltip";
import { defaultProps } from "@blocknote/core";
import { createReactBlockSpec } from "@blocknote/react";
import { QuestionInput } from "./inputs";
import {
  PANEL_LABEL_CLASS,
  PANEL_SELECT_BOX,
  PANEL_SELECT_CLASS,
  RULE_OPERATORS,
  RuleValueInput,
  operatorNeedsValue,
} from "./rule-editor";
import { type FormQuestionRef, useFormSchema } from "./schema-context";
import { type Conditional, parseConditional, parseJsonProp, parseOverride } from "./sections";

export const newQuestionBlock = (propertyId: string, long?: boolean) => ({
  type: "question",
  props: {
    propertyId,
    required: false,
    inputOverride: long ? JSON.stringify({ multiline: true }) : "{}",
  },
  content: [],
});

export const prefersLongAnswer = (property: { type: string; config?: Record<string, any> }) =>
  ["title", "text"].includes(property.type) && property.config?.multiline === true;

const TOGGLE_ROW_CLASS = "flex min-h-7 items-center justify-between gap-3 text-[14px]";

export const QuestionBlock = createReactBlockSpec(
  {
    type: "question",
    propSchema: {
      ...defaultProps,
      propertyId: { default: "" },
      description: { default: "" },
      required: { default: false },
      placeholder: { default: "" },
      inputOverride: { default: "{}" },
      conditional: { default: "" },
    },
    content: "inline",
  },
  {
    render: ({ block, editor, contentRef }) => {
      const { properties, questions } = useFormSchema();
      const property = properties.find((p) => p.id === block.props.propertyId);
      const override = parseOverride(block.props.inputOverride);
      const setOverride = (patch: Record<string, unknown>) => {
        const next: Record<string, unknown> = { ...override, ...patch };
        for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
        editor.updateBlock(block, { props: { inputOverride: JSON.stringify(next) } } as any);
      };

      return (
        <div className="group my-2 w-full min-w-0 rounded-[8px] bg-[var(--bg-primary)] p-4 shadow-[var(--shadow-card)] transition-shadow focus-within:shadow-[var(--shadow-card-hover)]">
          <div className="mb-1 flex min-h-6 items-center gap-2" contentEditable={false}>
            <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-[var(--text-tertiary)]">
              <Icon
                name={propertyIcons[property?.type ?? "text"] ?? "Square"}
                size={14}
                className="shrink-0"
              />
              <span className="min-w-0 truncate">{property?.name ?? "No property chosen"}</span>
            </span>
            {block.props.required ? (
              <span className="shrink-0 text-[12px] text-[var(--danger-text)]">Required</span>
            ) : null}
            <Popover>
              <Tooltip label="Question settings">
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className={cn(
                      iconButtonSmClass,
                      "easel-hover-reveal ml-auto text-[var(--text-tertiary)] data-[state=open]:bg-[var(--bg-active)] data-[state=open]:text-[var(--text-secondary)]",
                    )}
                    aria-label="Question settings"
                  >
                    <Settings2 size={14} aria-hidden />
                  </button>
                </PopoverTrigger>
              </Tooltip>
              <PopoverContent align="end" className="w-[280px] p-3">
                <div className="flex flex-col gap-2">
                  <Select
                    className={PANEL_SELECT_CLASS}
                    value={block.props.propertyId}
                    onValueChange={(propertyId) =>
                      editor.updateBlock(block, { props: { propertyId } } as any)
                    }
                    placeholder="Choose a property"
                    options={properties.map((p) => ({ value: p.id, label: p.name }))}
                  />
                  <Input
                    placeholder="Description"
                    aria-label="Description"
                    defaultValue={block.props.description}
                    onBlur={(e) =>
                      editor.updateBlock(block, { props: { description: e.target.value } } as any)
                    }
                  />
                  <Input
                    placeholder="Placeholder"
                    aria-label="Placeholder"
                    defaultValue={block.props.placeholder}
                    onBlur={(e) =>
                      editor.updateBlock(block, { props: { placeholder: e.target.value } } as any)
                    }
                  />
                  <label className={TOGGLE_ROW_CLASS}>
                    Required
                    <Switch
                      checked={!!block.props.required}
                      onCheckedChange={(required) =>
                        editor.updateBlock(block, { props: { required } } as any)
                      }
                    />
                  </label>
                  {property && ["title", "text"].includes(property.type) ? (
                    <>
                      <Select
                        className={PANEL_SELECT_CLASS}
                        value={override.multiline ? "long" : "short"}
                        onValueChange={(answer) => setOverride({ multiline: answer === "long" })}
                        options={[
                          { value: "short", label: "Short answer" },
                          { value: "long", label: "Long answer" },
                        ]}
                      />
                      {override.multiline ? (
                        <Input
                          type="number"
                          min={2}
                          max={20}
                          placeholder="Lines to show"
                          aria-label="Lines to show"
                          defaultValue={override.rows ?? 4}
                          onBlur={(e) =>
                            setOverride({
                              rows: Math.min(20, Math.max(2, Number(e.target.value) || 4)),
                            })
                          }
                        />
                      ) : null}
                    </>
                  ) : null}
                  {property && ["select", "status"].includes(property.type) ? (
                    <Select
                      className={PANEL_SELECT_CLASS}
                      value={override.display ?? "dropdown"}
                      onValueChange={(display) => setOverride({ display })}
                      options={[
                        { value: "dropdown", label: "Dropdown" },
                        { value: "chips", label: "Chips" },
                        { value: "radio", label: "Radio buttons" },
                      ]}
                    />
                  ) : null}
                  {property?.type === "multi_select" ? (
                    <>
                      <Select
                        className={PANEL_SELECT_CLASS}
                        value={override.display ?? "chips"}
                        onValueChange={(display) => setOverride({ display })}
                        options={[
                          { value: "chips", label: "Chips" },
                          { value: "checkboxes", label: "Checkboxes" },
                        ]}
                      />
                      <Input
                        type="number"
                        min={1}
                        placeholder="Maximum selections"
                        aria-label="Maximum selections"
                        defaultValue={override.maxSelections ?? ""}
                        onBlur={(e) => setOverride({ maxSelections: positiveInt(e.target.value) })}
                      />
                    </>
                  ) : null}
                  {property?.type === "number" ? (
                    <>
                      <div className="flex gap-2">
                        <Input
                          type="number"
                          placeholder="Min"
                          aria-label="Minimum"
                          defaultValue={override.min ?? ""}
                          onBlur={(e) => setOverride({ min: numberOrUndefined(e.target.value) })}
                        />
                        <Input
                          type="number"
                          placeholder="Max"
                          aria-label="Maximum"
                          defaultValue={override.max ?? ""}
                          onBlur={(e) => setOverride({ max: numberOrUndefined(e.target.value) })}
                        />
                      </div>
                      {Number.isFinite(override.min) && Number.isFinite(override.max) ? (
                        <label className={TOGGLE_ROW_CLASS}>
                          Show as slider
                          <Switch
                            checked={override.display === "slider"}
                            onCheckedChange={(on) =>
                              setOverride({ display: on ? "slider" : undefined })
                            }
                          />
                        </label>
                      ) : null}
                    </>
                  ) : null}
                  {property?.type === "date" ? (
                    <label className={TOGGLE_ROW_CLASS}>
                      Include time
                      <Switch
                        checked={!!override.withTime}
                        onCheckedChange={(withTime) => setOverride({ withTime })}
                      />
                    </label>
                  ) : null}
                  {property?.type === "person" ? (
                    <p className="text-[12px] text-[var(--text-tertiary)]">
                      Only shown on forms limited to workspace members.
                    </p>
                  ) : null}
                  {property?.type === "files" ? (
                    <>
                      <p className="text-[12px] text-[var(--text-tertiary)]">
                        Only shown on forms limited to workspace members. Uploads count toward the
                        workspace storage quota.
                      </p>
                      <div className="flex gap-2">
                        <Input
                          type="number"
                          min={1}
                          max={10}
                          placeholder="Max files"
                          aria-label="Maximum number of files"
                          defaultValue={override.maxCount ?? ""}
                          onBlur={(e) =>
                            setOverride({
                              maxCount: positiveInt(e.target.value, 10),
                            })
                          }
                        />
                        <Input
                          type="number"
                          min={1}
                          placeholder="Max MB"
                          aria-label="Maximum file size in megabytes"
                          defaultValue={
                            override.maxSizeBytes ? Math.round(override.maxSizeBytes / 1048576) : ""
                          }
                          onBlur={(e) => {
                            const mb = positiveInt(e.target.value);
                            setOverride({ maxSizeBytes: mb ? mb * 1048576 : undefined });
                          }}
                        />
                      </div>
                      <Input
                        placeholder="Accepted types, e.g. image/*, .pdf"
                        aria-label="Accepted file types"
                        defaultValue={(override.accept ?? []).join(", ")}
                        onBlur={(e) => {
                          const accept = e.target.value
                            .split(",")
                            .map((v) => v.trim())
                            .filter(Boolean);
                          setOverride({ accept: accept.length ? accept : undefined });
                        }}
                      />
                    </>
                  ) : null}
                  <ConditionalEditor block={block} editor={editor} questions={questions} />
                </div>
              </PopoverContent>
            </Popover>
          </div>
          <div ref={contentRef} className="text-[16px] font-medium leading-[22px]" />
          {block.props.description ? (
            <p
              contentEditable={false}
              className="mt-1 whitespace-pre-wrap text-[14px] leading-[20px] text-[var(--text-secondary)] [overflow-wrap:anywhere]"
            >
              {block.props.description}
            </p>
          ) : null}
          <div contentEditable={false} aria-hidden inert className="mt-3 opacity-80">
            {property ? (
              <QuestionInput
                property={property}
                value={undefined}
                onChange={() => {}}
                placeholder={block.props.placeholder}
                override={override}
                disabled
              />
            ) : (
              <p className="text-[13px] text-[var(--text-tertiary)]">
                Choose a property for this question.
              </p>
            )}
          </div>
        </div>
      );
    },
  },
);

function ConditionalEditor({
  block,
  editor,
  questions,
}: {
  block: any;
  editor: any;
  questions: FormQuestionRef[];
}) {
  const position = questions.findIndex((q) => q.id === block.id);
  const earlier = position < 0 ? questions : questions.slice(0, position);
  const conditional = parseConditional(block.props.conditional);
  const rule = conditional?.rules?.[0];
  return (
    <div className="mt-1 border-t border-[var(--border)] pt-3">
      <div className={`${PANEL_LABEL_CLASS} mb-1.5`}>Show this question when</div>
      <Select
        className={PANEL_SELECT_CLASS}
        placeholder="Always show"
        value={rule?.questionId ?? ""}
        onValueChange={(questionId) =>
          editor.updateBlock(block, {
            props: {
              conditional: questionId
                ? JSON.stringify({
                    match: "all",
                    rules: [
                      {
                        questionId,
                        operator: rule?.operator ?? "is_not_empty",
                        value: rule?.value ?? "",
                      },
                    ],
                  })
                : "",
            },
          } as any)
        }
        options={[
          { value: "", label: "Always show" },
          ...earlier.map((q) => ({ value: q.id, label: q.label })),
        ]}
      />
      {rule ? (
        <div className="mt-2 flex gap-2">
          <Select
            className={`${PANEL_SELECT_BOX} shrink-0`}
            value={rule.operator}
            onValueChange={(operator) =>
              editor.updateBlock(block, {
                props: {
                  conditional: JSON.stringify({ match: "all", rules: [{ ...rule, operator }] }),
                },
              } as any)
            }
            options={RULE_OPERATORS}
          />
          {operatorNeedsValue(rule.operator) ? (
            <RuleValueInput
              questionId={rule.questionId}
              value={rule.value}
              onChange={(value) =>
                editor.updateBlock(block, {
                  props: {
                    conditional: JSON.stringify({ match: "all", rules: [{ ...rule, value }] }),
                  },
                } as any)
              }
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const numberOrUndefined = (raw: string): number | undefined => {
  if (raw.trim() === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
};

const positiveInt = (raw: string, cap = 1000): number | undefined => {
  const value = Math.floor(Number(raw));
  return Number.isFinite(value) && value > 0 ? Math.min(cap, value) : undefined;
};

export { parseConditional, parseOverride };
