import { formatCombo } from "@/lib/keyboard";
import type { OnboardingStep } from "@/lib/onboarding";

export type StepCopy = {
  /** The checklist row. */
  label: string;
  hint: string;
  /** Shown on the collapsed card for a moment after the step is done. */
  done: string;
  /** The coach mark. */
  title: string;
  body: string;
};

/** Copy for each step. A function, because the shortcut is only known in the browser. */
export function stepCopy(step: OnboardingStep): StepCopy {
  const find = formatCombo("mod+k");
  switch (step) {
    case "search":
      return {
        label: `Find anything with ${find}`,
        hint: "Jump to any page, or search inside them.",
        done: "Opened search",
        title: "Find anything",
        body: `Press ${find} or click Search to jump to any page.`,
      };
    case "slash":
      return {
        label: "Add a block with /",
        hint: "Type / on a new line for headings, lists and more.",
        done: "Opened the block menu",
        title: "Add a block",
        body: "Click into the page and type / on a new line to add a heading, list, table or anything else.",
      };
    case "page":
      return {
        label: "Create a page",
        hint: "Start one with New page at the top of the sidebar.",
        done: "Created a page",
        title: "Create a page",
        body: "New page starts a blank page in Private, where only you can see it.",
      };
    case "icon":
      return {
        label: "Give a page an icon",
        hint: "An emoji or an image makes a page easy to spot.",
        done: "Added an icon",
        title: "Give a page an icon",
        body: "Pick an emoji or upload an image. It shows in the sidebar, in links and in search.",
      };
    case "share":
      return {
        label: "Share with your team",
        hint: "Invite people to a page, or publish it to the web.",
        done: "Opened Share",
        title: "Share with your team",
        body: "Invite people to this page, or publish it to the web.",
      };
  }
}

/** On phones Share lives in the ••• menu, so the mark points there instead. */
export const SHARE_MENU_BODY =
  "Open this menu and choose Share to invite people or publish the page.";
