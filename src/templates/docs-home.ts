import { bullet, callout, columns, divider, h, p, toggle } from "./build";
import type { BuiltInTemplate } from "./types";

export const docsHome: BuiltInTemplate = {
  id: "docs-home",
  category: "docs",
  name: "Docs home",
  description: "A landing page for a team wiki with quick links and how-tos.",
  emoji: "🏠",
  title: "Team home",
  blocks: [
    callout(
      "Welcome. Start here to find how we work, who to ask and where things live.",
      "👋",
      "yellow",
    ),
    h(2, "Quick links"),
    columns(
      [h(3, "Getting started"), bullet("Onboarding checklist"), bullet("Tools and accounts")],
      [h(3, "How we work"), bullet("Team rituals"), bullet("Decision process")],
      [h(3, "Resources"), bullet("Brand and templates"), bullet("Handbook")],
    ),
    divider(),
    h(2, "About the team"),
    p("What we do, who we serve and how to reach us."),
    h(2, "Frequently asked"),
    toggle("Where do I put a new document?", [
      p("Create it under the right section of this wiki."),
    ]),
    toggle("Who do I ask for access?", [p("Ask the team owner listed above.")]),
    h(2, "Contributing"),
    p("Every page should have an owner. Keep pages short, linked and up to date."),
  ],
};
