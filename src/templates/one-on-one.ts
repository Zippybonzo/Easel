import { bullet, callout, divider, h, p, todo } from "./build";
import type { BuiltInTemplate } from "./types";

export const oneOnOne: BuiltInTemplate = {
  id: "one-on-one",
  category: "meetings",
  name: "1:1 notes",
  description: "A running agenda for regular one-on-ones.",
  emoji: "🤝",
  title: "1:1 notes",
  blocks: [
    callout(
      "Both people add to the agenda before the meeting. Keep the history below.",
      "🤝",
      "green",
    ),
    h(2, "Check-in"),
    p("How are things going, in work and outside of it?"),
    h(2, "Agenda"),
    bullet("Topic to discuss"),
    bullet("Feedback to share"),
    h(2, "Progress and blockers"),
    bullet("What went well since last time"),
    bullet("Where help is needed"),
    h(2, "Growth"),
    p("Goals, skills and opportunities."),
    h(2, "Action items"),
    todo("Mine"),
    todo("Theirs"),
    divider(),
    h(2, "Previous conversations"),
    p("Paste last time's notes here so the thread stays in one place."),
  ],
};
