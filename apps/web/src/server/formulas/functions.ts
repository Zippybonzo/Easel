import {
  compareValues,
  equals,
  isEmptyValue,
  toBool,
  toDate,
  toList,
  toNum,
  toStr,
} from "./coerce";
import { type FType, type FValue, FormulaRuntimeError, T, isPage, isStyled, isUser } from "./types";

export type FnSig = {
  name: string;
  params: FType[];
  variadic?: FType;
  optional?: number;
  returns: FType | ((args: FType[]) => FType);
  description: string;
  special?: boolean;
  impl?: (args: FValue[], ctx: FnCtx) => FValue;
};

export type FnCtx = {
  now: Date;
  timezone?: string;
};

const MS = {
  milliseconds: 1,
  seconds: 1000,
  minutes: 60_000,
  hours: 3_600_000,
  days: 86_400_000,
  weeks: 604_800_000,
};

const requireDate = (v: FValue, fn: string): Date => {
  const d = toDate(v);
  if (!d) throw new FormulaRuntimeError(`${fn} expects a date`);
  return d;
};

function addUnits(d: Date, amount: number, unit: string): Date {
  const u = unit.toLowerCase();
  if (u === "years" || u === "year")
    return new Date(
      Date.UTC(
        d.getUTCFullYear() + amount,
        d.getUTCMonth(),
        d.getUTCDate(),
        d.getUTCHours(),
        d.getUTCMinutes(),
        d.getUTCSeconds(),
        d.getUTCMilliseconds(),
      ),
    );
  if (u === "quarters" || u === "quarter") return addUnits(d, amount * 3, "months");
  if (u === "months" || u === "month")
    return new Date(
      Date.UTC(
        d.getUTCFullYear(),
        d.getUTCMonth() + amount,
        d.getUTCDate(),
        d.getUTCHours(),
        d.getUTCMinutes(),
        d.getUTCSeconds(),
        d.getUTCMilliseconds(),
      ),
    );
  const ms = (MS as Record<string, number>)[u] ?? (MS as Record<string, number>)[`${u}s`];
  if (!ms) throw new FormulaRuntimeError(`Unknown date unit "${unit}"`);
  return new Date(d.getTime() + amount * ms);
}

function diffUnits(a: Date, b: Date, unit: string): number {
  const u = unit.toLowerCase().replace(/s$/, "");
  if (u === "year") return a.getUTCFullYear() - b.getUTCFullYear();
  if (u === "quarter")
    return (
      (a.getUTCFullYear() - b.getUTCFullYear()) * 4 +
      (Math.floor(a.getUTCMonth() / 3) - Math.floor(b.getUTCMonth() / 3))
    );
  if (u === "month")
    return (a.getUTCFullYear() - b.getUTCFullYear()) * 12 + (a.getUTCMonth() - b.getUTCMonth());
  const ms = (MS as Record<string, number>)[`${u}s`];
  if (!ms) throw new FormulaRuntimeError(`Unknown date unit "${unit}"`);
  return Math.trunc((a.getTime() - b.getTime()) / ms);
}

export function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - dayNum + 3);
  const firstThursday = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  const firstDayNum = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNum + 3);
  return 1 + Math.round((t.getTime() - firstThursday.getTime()) / 604_800_000);
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function formatDateWith(d: Date, pattern: string): string {
  const p2 = (n: number) => String(n).padStart(2, "0");
  const map: [RegExp, () => string][] = [
    [/YYYY/g, () => String(d.getUTCFullYear())],
    [/YY/g, () => String(d.getUTCFullYear()).slice(-2)],
    [/MMMM/g, () => MONTHS[d.getUTCMonth()]!],
    [/MMM/g, () => MONTHS[d.getUTCMonth()]!.slice(0, 3)],
    [/MM/g, () => p2(d.getUTCMonth() + 1)],
    [/dddd/g, () => DAYS[d.getUTCDay()]!],
    [/ddd/g, () => DAYS[d.getUTCDay()]!.slice(0, 3)],
    [/DD/g, () => p2(d.getUTCDate())],
    [/HH/g, () => p2(d.getUTCHours())],
    [/hh/g, () => p2(((d.getUTCHours() + 11) % 12) + 1)],
    [/mm/g, () => p2(d.getUTCMinutes())],
    [/ss/g, () => p2(d.getUTCSeconds())],
    [/\bA\b/g, () => (d.getUTCHours() < 12 ? "AM" : "PM")],
    [/\bD\b/g, () => String(d.getUTCDate())],
    [/\bM\b/g, () => String(d.getUTCMonth() + 1)],
    [/\bh\b/g, () => String(((d.getUTCHours() + 11) % 12) + 1)],
    [/\bW\b/g, () => String(isoWeek(d))],
  ];
  let out = pattern;
  for (const [re, fn] of map) out = out.replace(re, fn());
  return out;
}

const num =
  (f: (...a: number[]) => number, arity = 1): FnSig["impl"] =>
  (args) =>
    f(...args.slice(0, arity).map(toNum));

export const FUNCTIONS: Record<string, FnSig> = {
  if: {
    name: "if",
    params: [T.boolean, T.any, T.any],
    returns: (a) => (a[1] && a[2] ? (a[1].k === a[2].k ? a[1] : T.any) : T.any),
    description: "Returns one value if the condition is true, another if false.",
    special: true,
  },
  ifs: {
    name: "ifs",
    params: [T.boolean, T.any],
    variadic: T.any,
    returns: T.any,
    description: "Chains condition/value pairs, with an optional final fallback.",
    special: true,
  },
  let: {
    name: "let",
    params: [T.any, T.any, T.any],
    returns: T.any,
    description: "Binds a variable for use in an expression.",
    special: true,
  },
  lets: {
    name: "lets",
    params: [T.any, T.any, T.any],
    variadic: T.any,
    returns: T.any,
    description: "Binds several variables for use in an expression.",
    special: true,
  },
  and: {
    name: "and",
    params: [T.boolean, T.boolean],
    variadic: T.boolean,
    returns: T.boolean,
    description: "True when every argument is true.",
    special: true,
  },
  or: {
    name: "or",
    params: [T.boolean, T.boolean],
    variadic: T.boolean,
    returns: T.boolean,
    description: "True when any argument is true.",
    special: true,
  },
  not: {
    name: "not",
    params: [T.boolean],
    returns: T.boolean,
    description: "Inverts a boolean.",
    impl: (a) => !toBool(a[0]!),
  },
  empty: {
    name: "empty",
    params: [T.any],
    returns: T.boolean,
    description: "True when the value is empty.",
    impl: (a) => isEmptyValue(a[0]!),
  },
  length: {
    name: "length",
    params: [T.any],
    returns: T.number,
    description: "Length of a string or list.",
    impl: (a) => (Array.isArray(a[0]) ? a[0].length : toStr(a[0]!).length),
  },
  format: {
    name: "format",
    params: [T.any],
    returns: T.string,
    description: "Converts any value to text.",
    impl: (a) => toStr(a[0]!),
  },
  formatDate: {
    name: "formatDate",
    params: [T.date, T.string],
    returns: T.string,
    description: "Formats a date with a pattern such as YYYY-MM-DD.",
    impl: (a) => formatDateWith(requireDate(a[0]!, "formatDate"), toStr(a[1]!)),
  },
  toNumber: {
    name: "toNumber",
    params: [T.any],
    returns: T.number,
    description: "Parses a value as a number.",
    impl: (a) => {
      const n = toNum(a[0]!);
      return Number.isNaN(n) ? null : n;
    },
  },
  toDate: {
    name: "toDate",
    params: [T.any],
    returns: T.date,
    description: "Parses a value as a date.",
    impl: (a) => toDate(a[0]!),
  },
  parseDate: {
    name: "parseDate",
    params: [T.string],
    returns: T.date,
    description: "Parses an ISO 8601 string into a date.",
    impl: (a) => toDate(toStr(a[0]!)),
  },
  add: {
    name: "add",
    params: [T.number, T.number],
    returns: T.number,
    description: "Adds two numbers.",
    impl: num((a, b) => a + b, 2),
  },
  subtract: {
    name: "subtract",
    params: [T.number, T.number],
    returns: T.number,
    description: "Subtracts the second number from the first.",
    impl: num((a, b) => a - b, 2),
  },
  multiply: {
    name: "multiply",
    params: [T.number, T.number],
    returns: T.number,
    description: "Multiplies two numbers.",
    impl: num((a, b) => a * b, 2),
  },
  divide: {
    name: "divide",
    params: [T.number, T.number],
    returns: T.number,
    description: "Divides the first number by the second.",
    impl: (a) => {
      const d = toNum(a[1]!);
      if (d === 0) throw new FormulaRuntimeError("Cannot divide by zero");
      return toNum(a[0]!) / d;
    },
  },
  mod: {
    name: "mod",
    params: [T.number, T.number],
    returns: T.number,
    description: "Remainder after division.",
    impl: (a) => {
      const d = toNum(a[1]!);
      if (d === 0) throw new FormulaRuntimeError("Cannot divide by zero");
      return toNum(a[0]!) % d;
    },
  },
  pow: {
    name: "pow",
    params: [T.number, T.number],
    returns: T.number,
    description: "Raises a number to a power.",
    impl: num((a, b) => a ** b, 2),
  },
  sqrt: {
    name: "sqrt",
    params: [T.number],
    returns: T.number,
    description: "Square root.",
    impl: num(Math.sqrt),
  },
  cbrt: {
    name: "cbrt",
    params: [T.number],
    returns: T.number,
    description: "Cube root.",
    impl: num(Math.cbrt),
  },
  abs: {
    name: "abs",
    params: [T.number],
    returns: T.number,
    description: "Absolute value.",
    impl: num(Math.abs),
  },
  exp: {
    name: "exp",
    params: [T.number],
    returns: T.number,
    description: "e raised to a power.",
    impl: num(Math.exp),
  },
  ln: {
    name: "ln",
    params: [T.number],
    returns: T.number,
    description: "Natural logarithm.",
    impl: num(Math.log),
  },
  log10: {
    name: "log10",
    params: [T.number],
    returns: T.number,
    description: "Base 10 logarithm.",
    impl: num(Math.log10),
  },
  log2: {
    name: "log2",
    params: [T.number],
    returns: T.number,
    description: "Base 2 logarithm.",
    impl: num(Math.log2),
  },
  round: {
    name: "round",
    params: [T.number, T.number],
    optional: 1,
    returns: T.number,
    description: "Rounds to the nearest integer, or to N decimal places.",
    impl: (a) => {
      const places = a.length > 1 ? toNum(a[1]!) : 0;
      const f = 10 ** places;
      return Math.round(toNum(a[0]!) * f) / f;
    },
  },
  ceil: {
    name: "ceil",
    params: [T.number],
    returns: T.number,
    description: "Rounds up.",
    impl: num(Math.ceil),
  },
  floor: {
    name: "floor",
    params: [T.number],
    returns: T.number,
    description: "Rounds down.",
    impl: num(Math.floor),
  },
  sign: {
    name: "sign",
    params: [T.number],
    returns: T.number,
    description: "-1, 0 or 1.",
    impl: num(Math.sign),
  },
  max: {
    name: "max",
    params: [T.any],
    variadic: T.any,
    returns: T.number,
    description: "Largest of the arguments or of a list.",
    impl: (a) => {
      const xs = a
        .flatMap((v) => (Array.isArray(v) ? v : [v]))
        .map(toNum)
        .filter((n) => !Number.isNaN(n));
      return xs.length ? Math.max(...xs) : null;
    },
  },
  min: {
    name: "min",
    params: [T.any],
    variadic: T.any,
    returns: T.number,
    description: "Smallest of the arguments or of a list.",
    impl: (a) => {
      const xs = a
        .flatMap((v) => (Array.isArray(v) ? v : [v]))
        .map(toNum)
        .filter((n) => !Number.isNaN(n));
      return xs.length ? Math.min(...xs) : null;
    },
  },
  sum: {
    name: "sum",
    params: [T.any],
    variadic: T.any,
    returns: T.number,
    description: "Adds up the arguments or a list.",
    impl: (a) =>
      a
        .flatMap((v) => (Array.isArray(v) ? v : [v]))
        .map(toNum)
        .filter((n) => !Number.isNaN(n))
        .reduce((x, y) => x + y, 0),
  },
  mean: {
    name: "mean",
    params: [T.any],
    variadic: T.any,
    returns: T.number,
    description: "Average of the arguments or a list.",
    impl: (a) => {
      const xs = a
        .flatMap((v) => (Array.isArray(v) ? v : [v]))
        .map(toNum)
        .filter((n) => !Number.isNaN(n));
      return xs.length ? xs.reduce((x, y) => x + y, 0) / xs.length : null;
    },
  },
  median: {
    name: "median",
    params: [T.any],
    variadic: T.any,
    returns: T.number,
    description: "Median of the arguments or a list.",
    impl: (a) => {
      const xs = a
        .flatMap((v) => (Array.isArray(v) ? v : [v]))
        .map(toNum)
        .filter((n) => !Number.isNaN(n))
        .sort((x, y) => x - y);
      if (!xs.length) return null;
      const mid = Math.floor(xs.length / 2);
      return xs.length % 2 ? xs[mid]! : (xs[mid - 1]! + xs[mid]!) / 2;
    },
  },
  pi: { name: "pi", params: [], returns: T.number, description: "π.", impl: () => Math.PI },
  e: {
    name: "e",
    params: [],
    returns: T.number,
    description: "Euler's number.",
    impl: () => Math.E,
  },
  true: {
    name: "true",
    params: [],
    returns: T.boolean,
    description: "Boolean true.",
    impl: () => true,
  },
  false: {
    name: "false",
    params: [],
    returns: T.boolean,
    description: "Boolean false.",
    impl: () => false,
  },
  concat: {
    name: "concat",
    params: [T.any],
    variadic: T.any,
    returns: (a) => (a.some((t) => t.k === "list") ? T.list() : T.string),
    description: "Joins strings, or concatenates lists.",
    impl: (a) =>
      a.some((v) => Array.isArray(v))
        ? a.flatMap((v) => (Array.isArray(v) ? v : [v]))
        : a.map(toStr).join(""),
  },
  join: {
    name: "join",
    params: [T.string, T.any],
    variadic: T.any,
    returns: T.string,
    description: "Joins values with a separator.",
    impl: (a) => {
      const sep = toStr(a[0]!);
      return a
        .slice(1)
        .flatMap((v) => (Array.isArray(v) ? v : [v]))
        .filter((v) => !isEmptyValue(v))
        .map(toStr)
        .join(sep);
    },
  },
  slice: {
    name: "slice",
    params: [T.any, T.number, T.number],
    optional: 1,
    returns: (a) => a[0] ?? T.any,
    description: "Slice of a string or list.",
    impl: (a) => {
      const start = toNum(a[1]!);
      const end = a.length > 2 ? toNum(a[2]!) : undefined;
      return Array.isArray(a[0]) ? a[0].slice(start, end) : toStr(a[0]!).slice(start, end);
    },
  },
  substring: {
    name: "substring",
    params: [T.string, T.number, T.number],
    optional: 1,
    returns: T.string,
    description: "Part of a string.",
    impl: (a) => toStr(a[0]!).substring(toNum(a[1]!), a.length > 2 ? toNum(a[2]!) : undefined),
  },
  contains: {
    name: "contains",
    params: [T.any, T.any],
    returns: T.boolean,
    description: "True when a string or list contains the value.",
    impl: (a) =>
      Array.isArray(a[0])
        ? a[0].some((x) => equals(x, a[1]!))
        : toStr(a[0]!).includes(toStr(a[1]!)),
  },
  includes: {
    name: "includes",
    params: [T.any, T.any],
    returns: T.boolean,
    description: "Alias of contains.",
    impl: (a) =>
      Array.isArray(a[0])
        ? a[0].some((x) => equals(x, a[1]!))
        : toStr(a[0]!).includes(toStr(a[1]!)),
  },
  test: {
    name: "test",
    params: [T.string, T.string],
    returns: T.boolean,
    description: "True when the text matches a regular expression.",
    impl: (a) => new RegExp(toStr(a[1]!)).test(toStr(a[0]!)),
  },
  match: {
    name: "match",
    params: [T.string, T.string],
    returns: T.list(T.string),
    description: "All matches of a regular expression.",
    impl: (a) => [...toStr(a[0]!).matchAll(new RegExp(toStr(a[1]!), "g"))].map((m) => m[0]),
  },
  replace: {
    name: "replace",
    params: [T.string, T.string, T.string],
    returns: T.string,
    description: "Replaces the first regular-expression match.",
    impl: (a) => toStr(a[0]!).replace(new RegExp(toStr(a[1]!)), toStr(a[2]!)),
  },
  replaceAll: {
    name: "replaceAll",
    params: [T.string, T.string, T.string],
    returns: T.string,
    description: "Replaces every regular-expression match.",
    impl: (a) => toStr(a[0]!).replace(new RegExp(toStr(a[1]!), "g"), toStr(a[2]!)),
  },
  lower: {
    name: "lower",
    params: [T.string],
    returns: T.string,
    description: "Lowercases text.",
    impl: (a) => toStr(a[0]!).toLowerCase(),
  },
  upper: {
    name: "upper",
    params: [T.string],
    returns: T.string,
    description: "Uppercases text.",
    impl: (a) => toStr(a[0]!).toUpperCase(),
  },
  repeat: {
    name: "repeat",
    params: [T.string, T.number],
    returns: T.string,
    description: "Repeats text N times.",
    impl: (a) => toStr(a[0]!).repeat(Math.max(0, Math.min(1000, Math.trunc(toNum(a[1]!))))),
  },
  padStart: {
    name: "padStart",
    params: [T.string, T.number, T.string],
    returns: T.string,
    description: "Pads text at the start.",
    impl: (a) => toStr(a[0]!).padStart(Math.min(5000, toNum(a[1]!)), toStr(a[2]!) || " "),
  },
  padEnd: {
    name: "padEnd",
    params: [T.string, T.number, T.string],
    returns: T.string,
    description: "Pads text at the end.",
    impl: (a) => toStr(a[0]!).padEnd(Math.min(5000, toNum(a[1]!)), toStr(a[2]!) || " "),
  },
  split: {
    name: "split",
    params: [T.string, T.string],
    returns: T.list(T.string),
    description: "Splits text into a list.",
    impl: (a) => toStr(a[0]!).split(toStr(a[1]!)),
  },
  link: {
    name: "link",
    params: [T.string, T.string],
    returns: T.string,
    description: "Makes a link out of a label and URL.",
    impl: (a) => ({ __kind: "styled", text: toStr(a[0]!), styles: [], href: toStr(a[1]!) }),
  },
  style: {
    name: "style",
    params: [T.any, T.string],
    variadic: T.string,
    returns: T.string,
    description: "Applies styles such as b, i, u, s, c or a colour.",
    impl: (a) => {
      const base = a[0]!;
      const existing = isStyled(base)
        ? base
        : { __kind: "styled" as const, text: toStr(base), styles: [] as string[] };
      return {
        ...existing,
        styles: [...new Set([...existing.styles, ...a.slice(1).map(toStr)])],
      };
    },
  },
  unstyle: {
    name: "unstyle",
    params: [T.any],
    variadic: T.string,
    returns: T.string,
    description: "Removes styles from text.",
    impl: (a) => {
      const base = a[0]!;
      if (!isStyled(base)) return toStr(base);
      if (a.length === 1) return base.text;
      const drop = new Set(a.slice(1).map(toStr));
      return { ...base, styles: base.styles.filter((s) => !drop.has(s)) };
    },
  },
  now: {
    name: "now",
    params: [],
    returns: T.date,
    description: "The current date and time.",
    impl: (_a, ctx) => new Date(ctx.now),
  },
  today: {
    name: "today",
    params: [],
    returns: T.date,
    description: "Today at midnight.",
    impl: (_a, ctx) =>
      new Date(Date.UTC(ctx.now.getUTCFullYear(), ctx.now.getUTCMonth(), ctx.now.getUTCDate())),
  },
  timestamp: {
    name: "timestamp",
    params: [T.date],
    returns: T.number,
    description: "Milliseconds since the Unix epoch.",
    impl: (a) => requireDate(a[0]!, "timestamp").getTime(),
  },
  fromTimestamp: {
    name: "fromTimestamp",
    params: [T.number],
    returns: T.date,
    description: "Date from milliseconds since the Unix epoch.",
    impl: (a) => new Date(toNum(a[0]!)),
  },
  minute: {
    name: "minute",
    params: [T.date],
    returns: T.number,
    description: "Minute of the hour.",
    impl: (a) => requireDate(a[0]!, "minute").getUTCMinutes(),
  },
  hour: {
    name: "hour",
    params: [T.date],
    returns: T.number,
    description: "Hour of the day.",
    impl: (a) => requireDate(a[0]!, "hour").getUTCHours(),
  },
  day: {
    name: "day",
    params: [T.date],
    returns: T.number,
    description: "Day of the week, 0 for Sunday.",
    impl: (a) => requireDate(a[0]!, "day").getUTCDay(),
  },
  date: {
    name: "date",
    params: [T.date],
    returns: T.number,
    description: "Day of the month.",
    impl: (a) => requireDate(a[0]!, "date").getUTCDate(),
  },
  week: {
    name: "week",
    params: [T.date],
    returns: T.number,
    description: "ISO week number.",
    impl: (a) => isoWeek(requireDate(a[0]!, "week")),
  },
  month: {
    name: "month",
    params: [T.date],
    returns: T.number,
    description: "Month, 1 for January.",
    impl: (a) => requireDate(a[0]!, "month").getUTCMonth() + 1,
  },
  year: {
    name: "year",
    params: [T.date],
    returns: T.number,
    description: "Four-digit year.",
    impl: (a) => requireDate(a[0]!, "year").getUTCFullYear(),
  },
  dateAdd: {
    name: "dateAdd",
    params: [T.date, T.number, T.string],
    returns: T.date,
    description: "Adds an amount of a unit to a date.",
    impl: (a) => addUnits(requireDate(a[0]!, "dateAdd"), toNum(a[1]!), toStr(a[2]!)),
  },
  dateSubtract: {
    name: "dateSubtract",
    params: [T.date, T.number, T.string],
    returns: T.date,
    description: "Subtracts an amount of a unit from a date.",
    impl: (a) => addUnits(requireDate(a[0]!, "dateSubtract"), -toNum(a[1]!), toStr(a[2]!)),
  },
  dateBetween: {
    name: "dateBetween",
    params: [T.date, T.date, T.string],
    returns: T.number,
    description: "Difference between two dates in a unit.",
    impl: (a) =>
      diffUnits(requireDate(a[0]!, "dateBetween"), requireDate(a[1]!, "dateBetween"), toStr(a[2]!)),
  },
  dateRange: {
    name: "dateRange",
    params: [T.date, T.date],
    returns: T.list(T.date),
    description: "A date range from a start and an end.",
    impl: (a) => [requireDate(a[0]!, "dateRange"), requireDate(a[1]!, "dateRange")],
  },
  dateStart: {
    name: "dateStart",
    params: [T.any],
    returns: T.date,
    description: "Start of a date range.",
    impl: (a) => (Array.isArray(a[0]) ? toDate(a[0][0] ?? null) : toDate(a[0]!)),
  },
  dateEnd: {
    name: "dateEnd",
    params: [T.any],
    returns: T.date,
    description: "End of a date range.",
    impl: (a) => (Array.isArray(a[0]) ? toDate(a[0][a[0].length - 1] ?? null) : toDate(a[0]!)),
  },
  at: {
    name: "at",
    params: [T.list(), T.number],
    returns: (a) => (a[0]?.k === "list" ? a[0].of : T.any),
    description: "Item at an index.",
    impl: (a) => {
      const list = toList(a[0]!);
      const i = Math.trunc(toNum(a[1]!));
      return list[i < 0 ? list.length + i : i] ?? null;
    },
  },
  first: {
    name: "first",
    params: [T.list()],
    returns: (a) => (a[0]?.k === "list" ? a[0].of : T.any),
    description: "First item of a list.",
    impl: (a) => toList(a[0]!)[0] ?? null,
  },
  last: {
    name: "last",
    params: [T.list()],
    returns: (a) => (a[0]?.k === "list" ? a[0].of : T.any),
    description: "Last item of a list.",
    impl: (a) => {
      const l = toList(a[0]!);
      return l[l.length - 1] ?? null;
    },
  },
  flat: {
    name: "flat",
    params: [T.list()],
    returns: T.list(),
    description: "Flattens nested lists.",
    impl: (a) => toList(a[0]!).flatMap((v) => (Array.isArray(v) ? v : [v])),
  },
  reverse: {
    name: "reverse",
    params: [T.list()],
    returns: (a) => a[0] ?? T.list(),
    description: "Reverses a list.",
    impl: (a) => [...toList(a[0]!)].reverse(),
  },
  unique: {
    name: "unique",
    params: [T.list()],
    returns: (a) => a[0] ?? T.list(),
    description: "Removes duplicates from a list.",
    impl: (a) => {
      const out: FValue[] = [];
      for (const v of toList(a[0]!)) if (!out.some((x) => equals(x, v))) out.push(v);
      return out;
    },
  },
  map: {
    name: "map",
    params: [T.list(), T.any],
    returns: T.list(),
    description: "Transforms every item of a list.",
    special: true,
  },
  filter: {
    name: "filter",
    params: [T.list(), T.boolean],
    returns: (a) => a[0] ?? T.list(),
    description: "Keeps items matching a condition.",
    special: true,
  },
  find: {
    name: "find",
    params: [T.list(), T.boolean],
    returns: (a) => (a[0]?.k === "list" ? a[0].of : T.any),
    description: "First item matching a condition.",
    special: true,
  },
  findIndex: {
    name: "findIndex",
    params: [T.list(), T.boolean],
    returns: T.number,
    description: "Index of the first item matching a condition.",
    special: true,
  },
  some: {
    name: "some",
    params: [T.list(), T.boolean],
    returns: T.boolean,
    description: "True when any item matches.",
    special: true,
  },
  every: {
    name: "every",
    params: [T.list(), T.boolean],
    returns: T.boolean,
    description: "True when every item matches.",
    special: true,
  },
  sort: {
    name: "sort",
    params: [T.list(), T.any],
    optional: 1,
    returns: (a) => a[0] ?? T.list(),
    description: "Sorts a list, optionally by an expression.",
    special: true,
  },
  equal: {
    name: "equal",
    params: [T.any, T.any],
    returns: T.boolean,
    description: "True when two values are equal.",
    impl: (a) => equals(a[0]!, a[1]!),
  },
  unequal: {
    name: "unequal",
    params: [T.any, T.any],
    returns: T.boolean,
    description: "True when two values differ.",
    impl: (a) => !equals(a[0]!, a[1]!),
  },
  prop: {
    name: "prop",
    params: [T.string],
    returns: T.any,
    description: "The value of a property on this row.",
    special: true,
  },
  id: {
    name: "id",
    params: [T.any],
    optional: 1,
    returns: T.string,
    description: "The id of this page, a page or a person.",
    special: true,
  },
  name: {
    name: "name",
    params: [T.any],
    returns: T.string,
    description: "The name of a person or the title of a page.",
    impl: (a) => {
      const v = a[0]!;
      if (isUser(v)) return v.name;
      if (isPage(v)) return v.title;
      if (Array.isArray(v))
        return v.map((x) => (isUser(x) ? x.name : isPage(x) ? x.title : toStr(x))).join(", ");
      return toStr(v);
    },
  },
  email: {
    name: "email",
    params: [T.user],
    returns: T.string,
    description: "The email address of a person.",
    impl: (a) => {
      const v = a[0]!;
      if (isUser(v)) return v.email ?? "";
      if (Array.isArray(v))
        return v
          .filter(isUser)
          .map((u) => u.email ?? "")
          .join(", ");
      return "";
    },
  },
  compare: {
    name: "compare",
    params: [T.any, T.any],
    returns: T.number,
    description: "-1, 0 or 1 comparing two values.",
    impl: (a) => compareValues(a[0]!, a[1]!),
  },
};

export const functionNames = Object.keys(FUNCTIONS).sort();
export const LAZY_FUNCTIONS = new Set(
  Object.values(FUNCTIONS)
    .filter((f) => f.special)
    .map((f) => f.name),
);
export { addUnits, diffUnits };
