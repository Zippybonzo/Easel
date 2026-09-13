export type Fixture = {
  expression: string;
  expected: unknown;
  skipType?: boolean;
};

export const NOW = new Date("2026-06-15T12:30:45.000Z");

export const PROPS: Record<string, unknown> = {
  Name: "Cover art",
  Effort: 8,
  Price: 12.5,
  Quantity: 3,
  Done: true,
  Blocked: false,
  Due: new Date("2026-06-20T00:00:00.000Z"),
  Started: new Date("2026-06-10T00:00:00.000Z"),
  Tags: ["Sketch", "Colour"],
  Empty: null,
  Blank: "",
  Owner: [{ __kind: "user", id: "u1", name: "Ada", email: "ada@example.com" }],
  Related: [{ __kind: "page", id: "p1", title: "Reference" }],
  Numbers: [3, 1, 2],
};

const arithmetic: Fixture[] = [];
for (let a = 1; a <= 6; a++) {
  for (let b = 1; b <= 6; b++) {
    arithmetic.push({ expression: `${a} + ${b}`, expected: a + b });
    arithmetic.push({ expression: `${a} - ${b}`, expected: a - b });
    arithmetic.push({ expression: `${a} * ${b}`, expected: a * b });
    arithmetic.push({ expression: `${a} / ${b}`, expected: a / b });
    arithmetic.push({ expression: `${a} % ${b}`, expected: a % b });
  }
}

export const FIXTURES: Fixture[] = [
  ...arithmetic,

  { expression: "2 ^ 10", expected: 1024 },
  { expression: "2 ^ 3 ^ 2", expected: 512 },
  { expression: "-5 + 3", expected: -2 },
  { expression: "(2 + 3) * 4", expected: 20 },
  { expression: "2 + 3 * 4", expected: 14 },
  { expression: "10 / 4", expected: 2.5 },

  { expression: "1 == 1", expected: true },
  { expression: "1 != 2", expected: true },
  { expression: "1 < 2", expected: true },
  { expression: "2 <= 2", expected: true },
  { expression: "3 > 2", expected: true },
  { expression: "3 >= 4", expected: false },
  { expression: '"a" == "a"', expected: true },
  { expression: '"a" < "b"', expected: true },

  { expression: "true and false", expected: false },
  { expression: "true or false", expected: true },
  { expression: "not true", expected: false },
  { expression: "true and true and false", expected: false },
  { expression: "and(true, true, true)", expected: true },
  { expression: "or(false, false, true)", expected: true },
  { expression: "not(false)", expected: true },

  { expression: 'if(true, "yes", "no")', expected: "yes" },
  { expression: 'if(false, "yes", "no")', expected: "no" },
  { expression: "if(2 > 1, 10, 20)", expected: 10 },
  { expression: 'true ? "a" : "b"', expected: "a" },
  { expression: 'false ? "a" : "b"', expected: "b" },
  { expression: 'ifs(false, "a", true, "b", "c")', expected: "b" },
  { expression: 'ifs(false, "a", false, "b", "fallback")', expected: "fallback" },

  { expression: 'prop("Effort")', expected: 8 },
  { expression: 'prop("Effort") * 2', expected: 16 },
  { expression: 'prop("Price") * prop("Quantity")', expected: 37.5 },
  { expression: 'prop("Name")', expected: "Cover art" },
  { expression: 'prop("Done")', expected: true },
  { expression: 'prop("Blocked")', expected: false },
  { expression: 'empty(prop("Empty"))', expected: true },
  { expression: 'empty(prop("Blank"))', expected: true },
  { expression: 'empty(prop("Name"))', expected: false },

  { expression: 'length("hello")', expected: 5 },
  { expression: 'length(prop("Tags"))', expected: 2 },
  { expression: 'upper("abc")', expected: "ABC" },
  { expression: 'lower("ABC")', expected: "abc" },
  { expression: 'concat("a", "b", "c")', expected: "abc" },
  { expression: 'join("-", "a", "b")', expected: "a-b" },
  { expression: 'join(", ", prop("Tags"))', expected: "Sketch, Colour" },
  { expression: 'substring("abcdef", 1, 3)', expected: "bc" },
  { expression: 'slice("abcdef", 2)', expected: "cdef" },
  { expression: 'contains("hello", "ell")', expected: true },
  { expression: 'contains("hello", "xyz")', expected: false },
  { expression: 'test("hello", "^he")', expected: true },
  { expression: 'replace("aaa", "a", "b")', expected: "baa" },
  { expression: 'replaceAll("aaa", "a", "b")', expected: "bbb" },
  { expression: 'repeat("ab", 3)', expected: "ababab" },
  { expression: 'padStart("7", 3, "0")', expected: "007" },
  { expression: 'padEnd("7", 3, "0")', expected: "700" },
  { expression: 'split("a,b,c", ",")', expected: ["a", "b", "c"] },
  { expression: "format(42)", expected: "42" },
  { expression: "format(true)", expected: "true" },
  { expression: 'match("a1b2", "[0-9]")', expected: ["1", "2"] },

  { expression: "abs(-4)", expected: 4 },
  { expression: "sqrt(16)", expected: 4 },
  { expression: "cbrt(27)", expected: 3 },
  { expression: "round(2.567)", expected: 3 },
  { expression: "round(2.567, 2)", expected: 2.57 },
  { expression: "ceil(2.1)", expected: 3 },
  { expression: "floor(2.9)", expected: 2 },
  { expression: "sign(-9)", expected: -1 },
  { expression: "max(1, 9, 4)", expected: 9 },
  { expression: "min(1, 9, 4)", expected: 1 },
  { expression: "sum(1, 2, 3)", expected: 6 },
  { expression: 'sum(prop("Numbers"))', expected: 6 },
  { expression: "mean(2, 4, 6)", expected: 4 },
  { expression: "median(1, 2, 3, 4)", expected: 2.5 },
  { expression: "pow(2, 8)", expected: 256 },
  { expression: "mod(7, 3)", expected: 1 },
  { expression: "add(2, 3)", expected: 5 },
  { expression: "subtract(9, 4)", expected: 5 },
  { expression: "multiply(3, 4)", expected: 12 },
  { expression: "divide(9, 3)", expected: 3 },
  { expression: "log10(1000)", expected: 3 },
  { expression: "log2(8)", expected: 3 },
  { expression: 'toNumber("42")', expected: 42 },
  { expression: 'toNumber("abc")', expected: null },

  { expression: 'year(prop("Due"))', expected: 2026 },
  { expression: 'month(prop("Due"))', expected: 6 },
  { expression: 'date(prop("Due"))', expected: 20 },
  { expression: 'day(prop("Due"))', expected: 6 },
  { expression: 'hour(prop("Due"))', expected: 0 },
  { expression: 'minute(prop("Due"))', expected: 0 },
  { expression: 'dateBetween(prop("Due"), prop("Started"), "days")', expected: 10 },
  { expression: 'dateBetween(prop("Due"), now(), "days")', expected: 4 },
  { expression: 'formatDate(prop("Due"), "YYYY-MM-DD")', expected: "2026-06-20" },
  { expression: 'formatDate(prop("Due"), "DD/MM/YYYY")', expected: "20/06/2026" },
  { expression: 'formatDate(prop("Due"), "MMMM")', expected: "June" },
  { expression: 'year(dateAdd(prop("Due"), 1, "years"))', expected: 2027 },
  { expression: 'date(dateAdd(prop("Due"), 5, "days"))', expected: 25 },
  { expression: 'date(dateSubtract(prop("Due"), 5, "days"))', expected: 15 },
  { expression: "year(today())", expected: 2026 },
  { expression: 'timestamp(prop("Due")) > 0', expected: true },
  { expression: 'year(fromTimestamp(timestamp(prop("Due"))))', expected: 2026 },
  { expression: 'year(parseDate("2030-01-01"))', expected: 2030 },
  { expression: 'date(dateStart(dateRange(prop("Started"), prop("Due"))))', expected: 10 },
  { expression: 'date(dateEnd(dateRange(prop("Started"), prop("Due"))))', expected: 20 },

  { expression: 'at(prop("Tags"), 0)', expected: "Sketch" },
  { expression: 'first(prop("Tags"))', expected: "Sketch" },
  { expression: 'last(prop("Tags"))', expected: "Colour" },
  { expression: 'length(reverse(prop("Tags")))', expected: 2 },
  { expression: 'first(reverse(prop("Tags")))', expected: "Colour" },
  { expression: 'first(sort(prop("Numbers")))', expected: 1 },
  { expression: 'last(sort(prop("Numbers")))', expected: 3 },
  { expression: "length(unique([1, 1, 2]))", expected: 2 },
  { expression: "length(flat([[1, 2], [3]]))", expected: 3 },
  { expression: 'includes(prop("Tags"), "Sketch")', expected: true },
  { expression: 'sum(map(prop("Numbers"), current * 2))', expected: 12 },
  { expression: 'length(filter(prop("Numbers"), current > 1))', expected: 2 },
  { expression: 'find(prop("Numbers"), current > 2)', expected: 3 },
  { expression: 'findIndex(prop("Numbers"), current == 1)', expected: 1 },
  { expression: 'some(prop("Numbers"), current > 2)', expected: true },
  { expression: 'every(prop("Numbers"), current > 0)', expected: true },
  { expression: 'sum(map(prop("Numbers"), index))', expected: 3 },

  { expression: "let(x, 5, x * 2)", expected: 10 },
  { expression: "lets(x, 2, y, 3, x * y)", expected: 6 },
  { expression: 'let(total, prop("Price") * prop("Quantity"), round(total))', expected: 38 },

  { expression: 'name(first(prop("Owner")))', expected: "Ada" },
  { expression: 'email(first(prop("Owner")))', expected: "ada@example.com" },
  { expression: 'name(first(prop("Related")))', expected: "Reference" },
  { expression: "id()", expected: "page-1" },

  { expression: "equal(1, 1)", expected: true },
  { expression: "unequal(1, 2)", expected: true },
  { expression: "compare(1, 2)", expected: -1 },

  { expression: 'format(link("Easel", "https://example.com"))', expected: "Easel" },
  { expression: 'format(style("bold", "b"))', expected: "bold" },
  { expression: 'unstyle(style("bold", "b"))', expected: "bold" },

  { expression: 'prop("Effort") > 5 ? "big" : "small"', expected: "big" },
  { expression: 'if(empty(prop("Empty")), "none", prop("Name"))', expected: "none" },
  { expression: 'if(prop("Done"), "✅", "⬜")', expected: "✅" },
  { expression: 'concat(prop("Name"), " — ", format(prop("Effort")))', expected: "Cover art — 8" },
  { expression: 'round(prop("Price") * prop("Quantity") * 1.2, 2)', expected: 45 },
  {
    expression: 'if(dateBetween(prop("Due"), now(), "days") < 0, "Overdue", "On time")',
    expected: "On time",
  },
  { expression: 'join(", ", sort(prop("Tags")))', expected: "Colour, Sketch" },
  { expression: 'length(prop("Name")) + length(prop("Tags"))', expected: 11 },
  { expression: 'upper(slice(prop("Name"), 0, 5))', expected: "COVER" },
  { expression: "pi() > 3", expected: true },
  { expression: "e() > 2", expected: true },
  { expression: "true()", expected: true },
  { expression: "false()", expected: false },
];

export const ERROR_FIXTURES: { expression: string; kind: "syntax" | "type" | "runtime" }[] = [
  { expression: "1 +", kind: "syntax" },
  { expression: "(1 + 2", kind: "syntax" },
  { expression: '"unterminated', kind: "syntax" },
  { expression: "1 @ 2", kind: "syntax" },
  { expression: 'prop("Missing")', kind: "type" },
  { expression: "unknownFunction(1)", kind: "type" },
  { expression: "upper()", kind: "type" },
  { expression: "1 / 0", kind: "runtime" },
  { expression: "mod(1, 0)", kind: "runtime" },
];
