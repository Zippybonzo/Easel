import { bullet, callout, columns, h, p, todo } from "./build";
import type { BuiltInTemplate } from "./types";

const day = (name: string) => [h(3, name), todo("Top priority"), todo("Something small"), p()];

export const weeklyPlan: BuiltInTemplate = {
  id: "weekly-plan",
  category: "personal",
  name: "Weekly plan",
  description: "Set your focus for the week and plan each day.",
  emoji: "📅",
  title: "Weekly plan",
  blocks: [
    callout("Pick three things that would make this week a success.", "🎯", "yellow"),
    h(2, "This week's focus"),
    todo("Focus one"),
    todo("Focus two"),
    todo("Focus three"),
    h(2, "Days"),
    columns([...day("Monday"), ...day("Tuesday")], [...day("Wednesday"), ...day("Thursday")]),
    h(3, "Friday"),
    todo("Top priority"),
    todo("Wrap up and review the week"),
    h(2, "Notes"),
    bullet("Anything to remember"),
    h(2, "End of week review"),
    p("What went well, what didn't, and what to carry into next week?"),
  ],
};
