export const layoutLabels = {
  table: "Table",
  board: "Board",
  gallery: "Gallery",
  list: "List",
  calendar: "Calendar",
  timeline: "Timeline",
  chart: "Chart",
  map: "Map",
  feed: "Feed",
  form: "Form",
} as const;

export const layoutIcons = {
  table: "Table2",
  board: "Columns3",
  gallery: "LayoutGrid",
  list: "List",
  calendar: "Calendar",
  timeline: "GanttChart",
  chart: "BarChart3",
  map: "Map",
  feed: "Newspaper",
  form: "ClipboardList",
} as const;

export type LayoutId = keyof typeof layoutLabels;

export const layoutOrder: LayoutId[] = [
  "table",
  "board",
  "gallery",
  "list",
  "chart",
  "timeline",
  "feed",
  "map",
  "calendar",
  "form",
];

export const propertyIcons: Record<string, string> = {
  title: "Type",
  text: "AlignLeft",
  number: "Hash",
  select: "ChevronDownCircle",
  multi_select: "List",
  status: "CircleDashed",
  date: "Calendar",
  person: "User",
  files: "Paperclip",
  checkbox: "SquareCheck",
  url: "Link",
  email: "Mail",
  phone: "Phone",
  formula: "Sigma",
  relation: "ArrowUpRight",
  rollup: "Combine",
  created_time: "Clock",
  last_edited_time: "History",
  created_by: "UserPlus",
  last_edited_by: "UserCog",
  unique_id: "Fingerprint",
  button: "MousePointerClick",
  place: "MapPin",
  verification: "BadgeCheck",
};
