"use client";

import { Icon } from "@/ui/icon";
import type { ChartOptions, GroupBucket, PropertyDTO } from "../../types";
import { aggregationLabels } from "../../types";
import { propertyIcons } from "../../ui/layout-meta";
import { ChoiceRow, Divider, SectionLabel, ToggleRow } from "../../ui/settings-rows";

const NONE = "__none";
const DATE_TYPES = ["date", "created_time", "last_edited_time"];
const SERIES_TYPES = ["select", "status", "multi_select", "person", "checkbox"];
const NUMERIC_TYPES = ["number", "formula", "rollup"];
const UNCHARTABLE = ["button", "files", "place"];
const MEASURES = ["count_all", "sum", "average", "median", "min", "max"] as const;

export type ChartSettingsValue = Pick<
  ChartOptions,
  | "xAxis"
  | "yAxis"
  | "groupBy"
  | "orientation"
  | "colorScheme"
  | "showDataLabels"
  | "showLegend"
  | "height"
  | "gridLines"
  | "smoothLines"
> & { chartType: ChartOptions["chartType"] };

const typeLabels: Record<ChartOptions["chartType"], string> = {
  bar: "Bar",
  line: "Line",
  donut: "Donut",
  number: "Number",
};

const sortChoices = [
  { value: "xAxis:asc", label: "Property order" },
  { value: "xAxis:desc", label: "Property order, reversed" },
  { value: "yAxis:desc", label: "Value, high to low" },
  { value: "yAxis:asc", label: "Value, low to high" },
];

const bucketChoices: { value: GroupBucket; label: string }[] = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "year", label: "Year" },
  { value: "relative", label: "Relative" },
];

const propertyChoice = (p: PropertyDTO) => ({
  value: p.id,
  label: p.name,
  icon: <Icon name={propertyIcons[p.type] ?? "Square"} size={14} />,
});

/**
 * The data and display settings of a chart, shared by the chart view and dashboard chart
 * widgets. `types` limits the chart types on offer; pass one to hide the picker.
 */
export function ChartSettingsPanel({
  properties,
  options,
  onChange,
  types = ["bar", "line", "donut", "number"],
  disabled,
}: {
  properties: PropertyDTO[];
  options: ChartSettingsValue;
  onChange: (patch: Partial<ChartSettingsValue>) => void;
  types?: ChartOptions["chartType"][];
  disabled?: boolean;
}) {
  const chartType = options.chartType ?? "bar";
  const isNumber = chartType === "number";
  const isDonut = chartType === "donut";
  const isBar = chartType === "bar";
  const isLine = chartType === "line";
  const aggregation = options.yAxis?.aggregation ?? "count_all";
  const xAxis = options.xAxis ?? { propertyId: "" };
  const xProperty = properties.find((p) => p.id === xAxis.propertyId);
  const patchX = (next: Partial<ChartOptions["xAxis"]>) =>
    onChange({ xAxis: { ...xAxis, ...next } as ChartOptions["xAxis"] });

  return (
    <div className="flex flex-col">
      <SectionLabel>Data</SectionLabel>
      {types.length > 1 ? (
        <ChoiceRow
          label="Chart type"
          value={chartType}
          disabled={disabled}
          options={types.map((t) => ({ value: t, label: typeLabels[t] }))}
          onChange={(value) => onChange({ chartType: value })}
        />
      ) : null}
      {!isNumber ? (
        <ChoiceRow
          label={isDonut ? "Slice by" : "X axis"}
          value={xAxis.propertyId || null}
          disabled={disabled}
          options={properties.filter((p) => !UNCHARTABLE.includes(p.type)).map(propertyChoice)}
          onChange={(propertyId) => {
            const next = properties.find((p) => p.id === propertyId);
            patchX({
              propertyId,
              bucket: next && DATE_TYPES.includes(next.type) ? (xAxis.bucket ?? "week") : undefined,
            });
          }}
        />
      ) : null}
      {!isNumber && xProperty && DATE_TYPES.includes(xProperty.type) ? (
        <ChoiceRow
          label="Group dates by"
          value={xAxis.bucket ?? "week"}
          disabled={disabled}
          options={bucketChoices}
          onChange={(bucket) => patchX({ bucket })}
        />
      ) : null}
      <ChoiceRow
        label="Measure"
        value={aggregation}
        disabled={disabled}
        options={MEASURES.map((a) => ({
          value: a,
          label: a === "count_all" ? "Count" : aggregationLabels[a],
        }))}
        onChange={(value) =>
          onChange({
            yAxis: {
              aggregation: value,
              propertyId:
                value === "count_all"
                  ? undefined
                  : (options.yAxis?.propertyId ??
                    properties.find((p) => NUMERIC_TYPES.includes(p.type))?.id),
            },
          })
        }
      />
      {aggregation !== "count_all" ? (
        <ChoiceRow
          label="Of property"
          value={options.yAxis?.propertyId ?? null}
          disabled={disabled}
          options={properties.filter((p) => NUMERIC_TYPES.includes(p.type)).map(propertyChoice)}
          onChange={(propertyId) => onChange({ yAxis: { aggregation, propertyId } })}
        />
      ) : null}
      {isBar || isLine ? (
        <ChoiceRow
          label="Group by"
          value={options.groupBy?.propertyId ?? NONE}
          disabled={disabled}
          options={[
            { value: NONE, label: "None" },
            ...properties
              .filter((p) => SERIES_TYPES.includes(p.type) && p.id !== xAxis.propertyId)
              .map(propertyChoice),
          ]}
          onChange={(propertyId) =>
            onChange({
              groupBy:
                propertyId === NONE ? null : { propertyId, stacked: options.groupBy?.stacked },
            })
          }
        />
      ) : null}
      {!isNumber ? (
        <>
          <ChoiceRow
            label="Sort"
            value={`${xAxis.sortBy ?? "xAxis"}:${xAxis.direction ?? "asc"}`}
            disabled={disabled}
            options={sortChoices}
            onChange={(value) => {
              const [sortBy, direction] = value.split(":") as ["xAxis" | "yAxis", "asc" | "desc"];
              patchX({ sortBy, direction });
            }}
          />
          <ChoiceRow
            label="Show up to"
            value={String(xAxis.limit ?? 20)}
            disabled={disabled}
            options={[5, 10, 20, 50, 100].map((n) => ({ value: String(n), label: `${n} groups` }))}
            onChange={(value) => patchX({ limit: Number(value) })}
          />
          {isLine ? (
            <ToggleRow
              label="Cumulative"
              checked={!!xAxis.cumulative}
              disabled={disabled}
              onChange={(cumulative) => patchX({ cumulative })}
            />
          ) : null}

          <Divider />
          <SectionLabel>Display</SectionLabel>
          {isBar && options.groupBy?.propertyId ? (
            <ToggleRow
              label="Stacked"
              checked={!!options.groupBy.stacked}
              disabled={disabled}
              onChange={(stacked) => onChange({ groupBy: { ...options.groupBy!, stacked } })}
            />
          ) : null}
          {isBar ? (
            <ToggleRow
              label="Horizontal"
              checked={options.orientation === "horizontal"}
              disabled={disabled}
              onChange={(v) => onChange({ orientation: v ? "horizontal" : "vertical" })}
            />
          ) : null}
          {isLine ? (
            <ToggleRow
              label="Smooth lines"
              checked={!!options.smoothLines}
              disabled={disabled}
              onChange={(smoothLines) => onChange({ smoothLines })}
            />
          ) : null}
          {!isLine ? (
            <ToggleRow
              label={isDonut ? "Percentages" : "Data labels"}
              checked={!!options.showDataLabels}
              disabled={disabled}
              onChange={(showDataLabels) => onChange({ showDataLabels })}
            />
          ) : null}
          <ToggleRow
            label="Legend"
            checked={options.showLegend !== false}
            disabled={disabled}
            onChange={(showLegend) => onChange({ showLegend })}
          />
          {!isDonut ? (
            <ToggleRow
              label="Grid lines"
              checked={options.gridLines !== false}
              disabled={disabled}
              onChange={(gridLines) => onChange({ gridLines })}
            />
          ) : null}
          <ChoiceRow
            label="Height"
            value={options.height ?? "medium"}
            disabled={disabled}
            options={[
              { value: "small", label: "Small" },
              { value: "medium", label: "Medium" },
              { value: "large", label: "Large" },
            ]}
            onChange={(height) => onChange({ height })}
          />
          <ChoiceRow
            label="Colours"
            value={options.colorScheme ?? "default"}
            disabled={disabled}
            options={[
              { value: "default", label: "Default" },
              { value: "blue", label: "Blue" },
              { value: "green", label: "Green" },
              { value: "warm", label: "Warm" },
              { value: "mono", label: "Monochrome" },
            ]}
            onChange={(colorScheme) => onChange({ colorScheme })}
          />
        </>
      ) : null}
    </div>
  );
}
