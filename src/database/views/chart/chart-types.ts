import { BarChart3, Hash, LineChart, PieChart } from "@/ui/icons";

/** Kept apart from the chart view so pickers can list the types without loading recharts. */
export const CHART_TYPES = [
  { type: "bar", label: "Bar", Icon: BarChart3 },
  { type: "line", label: "Line", Icon: LineChart },
  { type: "donut", label: "Donut", Icon: PieChart },
  { type: "number", label: "Number", Icon: Hash },
] as const;
