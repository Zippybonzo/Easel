# Formula language

Easel implements a faithful subset of Notion's Formulas 2.0: a tokeniser, a Pratt parser, a
static typechecker, and a tree-walking evaluator, all in `src/server/formulas`. The same code
runs on the server (to persist results) and in the browser (to preview the current row while
you type).

## Types

`number`, `string`, `boolean`, `date`, `list<T>`, `page`, `user`, `null`. `null` is assignable
to anything; `any` appears where a property's type cannot be narrowed (rollups, for example).

## Operators

| Precedence | Operators | Associativity |
|---|---|---|
| 1 | `or`, `\|\|` | left |
| 2 | `and`, `&&` | left |
| 3 | `==`, `=`, `!=`, `<>` | left |
| 4 | `<`, `>`, `<=`, `>=` | left |
| 5 | `+`, `-` | left |
| 6 | `*`, `/`, `%` | left |
| 7 | `^` | right |

Unary `-` and `not` / `!` bind tighter than any binary operator. The ternary `cond ? a : b`
sits below everything. `.` calls a function with the value on its left as the first argument,
so `prop("Due").dateBetween(now(), "days")` is `dateBetween(prop("Due"), now(), "days")`.

`+` concatenates when either side is a string, concatenates lists when either side is a list,
shifts a date by milliseconds when the left side is a date, and otherwise adds numbers.
`-` between two dates gives milliseconds.

## Functions

**Logic** — `if`, `ifs`, `and`, `or`, `not`, `empty`, `equal`, `unequal`, `compare`, `true`, `false`

**Numbers** — `add`, `subtract`, `multiply`, `divide`, `mod`, `pow`, `sqrt`, `cbrt`, `abs`, `exp`, `ln`, `log10`, `log2`, `round`, `ceil`, `floor`, `sign`, `max`, `min`, `sum`, `mean`, `median`, `toNumber`, `pi`, `e`

**Text** — `length`, `format`, `concat`, `join`, `slice`, `substring`, `contains`, `includes`, `test`, `match`, `replace`, `replaceAll`, `lower`, `upper`, `repeat`, `padStart`, `padEnd`, `split`, `link`, `style`, `unstyle`

**Dates** — `now`, `today`, `minute`, `hour`, `day`, `date`, `week`, `month`, `year`, `dateAdd`, `dateSubtract`, `dateBetween`, `dateRange`, `dateStart`, `dateEnd`, `timestamp`, `fromTimestamp`, `parseDate`, `toDate`, `formatDate`

**Lists** — `at`, `first`, `last`, `map`, `filter`, `find`, `findIndex`, `some`, `every`, `flat`, `reverse`, `sort`, `unique`

**Context** — `prop`, `id`, `name`, `email`, `let`, `lets`

`map`, `filter`, `find`, `findIndex`, `some`, `every` and `sort` bind `current` and `index`
inside their second argument. `let(name, value, expression)` and
`lets(n1, v1, n2, v2, …, expression)` bind variables.

`day()` returns the day of the week (0 = Sunday); `date()` returns the day of the month;
`month()` returns 1–12. `dateBetween(a, b, unit)` is `a − b`, so
`dateBetween(prop("Due"), now(), "days")` is positive while the due date is in the future.
Units: `years`, `quarters`, `months`, `weeks`, `days`, `hours`, `minutes`, `seconds`,
`milliseconds`.

`formatDate` understands `YYYY YY MMMM MMM MM M DD D dddd ddd HH hh mm ss A h W`.

## Errors

Every error carries a message, a character position and a length, which the editor underlines.
Syntax errors come from the tokeniser and parser, type errors from the checker, and runtime
errors (division by zero, a date function given something that is not a date, an expression
that exceeds the 200,000-step budget) from the evaluator.

## Recomputation

`rebuildDependencyGraph` compiles every formula in a database and records which property feeds
which, plus whether any formula is time-dependent. A value write enqueues `recompute` for the
transitive dependents only. Relation changes recompute the rollups on both sides. The hourly
cron recomputes databases flagged time-dependent.

## Examples

```
prop("Price") * prop("Quantity")
if(empty(prop("Owner")), "Unassigned", name(first(prop("Owner"))))
dateBetween(prop("Due"), now(), "days") < 0 ? "Overdue" : "On time"
join(", ", sort(prop("Tags")))
let(total, sum(map(prop("Line items"), current.prop("Amount"))), format(round(total, 2)))
formatDate(dateAdd(prop("Start"), 14, "days"), "ddd D MMM YYYY")
```
