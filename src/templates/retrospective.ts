import { bullet, callout, columns, h, p, todo } from "./build";
import type { BuiltInTemplate } from "./types";

export const retrospective: BuiltInTemplate = {
  id: "retrospective",
  category: "projects",
  name: "Retrospective",
  description: "Look back on a sprint or project: what worked, what didn't, what to change.",
  emoji: "🔁",
  title: "Retrospective",
  blocks: [
    callout(
      "Everyone adds cards before the session. Discuss, then turn the best ideas into actions.",
      "🔁",
      "orange",
    ),
    p([{ text: "Period: ", bold: true }, "Sprint or project name and dates"]),
    columns(
      [h(3, "Went well"), bullet("Something to keep doing"), bullet("A win worth celebrating")],
      [
        h(3, "Didn't go well"),
        bullet("Something that slowed us down"),
        bullet("A recurring frustration"),
      ],
      [h(3, "Ideas"), bullet("Something to try next time")],
    ),
    h(2, "Themes"),
    p("Group the notes above into a few themes."),
    h(2, "Actions"),
    todo("Owner: change to try next period"),
    todo("Owner: change to try next period"),
    h(2, "Follow up"),
    p("Review these actions at the start of the next retrospective."),
    bullet("Did the last set of actions land?"),
  ],
};
