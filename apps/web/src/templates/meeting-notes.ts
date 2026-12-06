import { bullet, callout, divider, h, p, todo } from "./build";
import type { BuiltInTemplate } from "./types";

export const meetingNotes: BuiltInTemplate = {
  id: "meeting-notes",
  category: "meetings",
  name: "Meeting notes",
  description: "Agenda, discussion, decisions and action items in one place.",
  emoji: "📝",
  title: "Meeting notes",
  blocks: [
    callout("Date, attendees and the goal of this meeting.", "🗓️", "blue"),
    p([{ text: "Date: ", bold: true }, "Add a date"]),
    p([{ text: "Attendees: ", bold: true }, "Mention the people in the room"]),
    p([{ text: "Goal: ", bold: true }, "What should be true when this meeting ends?"]),
    divider(),
    h(2, "Agenda"),
    bullet("Topic one"),
    bullet("Topic two"),
    bullet("Topic three"),
    h(2, "Discussion"),
    p("Capture the key points as they come up."),
    h(2, "Decisions"),
    bullet("What was decided, and why"),
    h(2, "Action items"),
    todo("Owner: what needs to happen, by when"),
    todo("Owner: what needs to happen, by when"),
    todo("Owner: what needs to happen, by when"),
    h(2, "Parking lot"),
    bullet("Topics for a later conversation"),
  ],
};
