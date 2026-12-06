"use client";

import {
  BarChart3,
  BarChartHorizontal,
  Calendar,
  Columns3,
  Hash,
  LayoutGrid,
  LineChart,
  List,
  PieChart,
  Table2,
} from "@/ui/icons";
import type { ReactNode } from "react";
import type { WidgetPreset } from "./config";

type PresetMeta = { label: string; description: string; icon: (size: number) => ReactNode };

export const presetMeta: Record<WidgetPreset, PresetMeta> = {
  bar: {
    label: "Bar chart",
    description: "Compare counts or totals across groups",
    icon: (size) => <BarChart3 size={size} />,
  },
  bar_horizontal: {
    label: "Horizontal bar",
    description: "Rank groups with long names",
    icon: (size) => <BarChartHorizontal size={size} />,
  },
  line: {
    label: "Line chart",
    description: "Show how something changes over time",
    icon: (size) => <LineChart size={size} />,
  },
  donut: {
    label: "Donut chart",
    description: "Show each group’s share of the whole",
    icon: (size) => <PieChart size={size} />,
  },
  number: {
    label: "Number",
    description: "Highlight one figure, like a count or a sum",
    icon: (size) => <Hash size={size} />,
  },
  table: {
    label: "Table",
    description: "A compact table of rows",
    icon: (size) => <Table2 size={size} />,
  },
  list: {
    label: "List",
    description: "A tidy list of pages",
    icon: (size) => <List size={size} />,
  },
  board: {
    label: "Board",
    description: "Cards grouped into columns",
    icon: (size) => <Columns3 size={size} />,
  },
  gallery: {
    label: "Gallery",
    description: "A grid of cards",
    icon: (size) => <LayoutGrid size={size} />,
  },
  calendar: {
    label: "Calendar",
    description: "Rows on a month calendar",
    icon: (size) => <Calendar size={size} />,
  },
};

export const presetGroups: { label: string; presets: WidgetPreset[] }[] = [
  { label: "Charts", presets: ["bar", "bar_horizontal", "line", "donut"] },
  { label: "Numbers", presets: ["number"] },
  { label: "Views", presets: ["table", "list", "board", "gallery", "calendar"] },
];
