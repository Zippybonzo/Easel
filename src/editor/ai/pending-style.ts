import { createStyleSpec } from "@blocknote/core";

/**
 * Marks text AI has written that the person who asked has not kept yet. It lives in the shared
 * document (so everyone on the page sees the wash while AI writes, and a half-result someone
 * walked away from can still be found and settled), and its value is the writing session's
 * key. Exports, search and published pages ignore it: it is state, not formatting.
 */
export const AI_PENDING = "aiPending";

export const AiPendingStyle = createStyleSpec(
  { type: AI_PENDING, propSchema: "string" },
  {
    render: (value) => {
      const dom = document.createElement("span");
      dom.className = "ai-pending-mark";
      if (value) dom.setAttribute("data-ai-session", value);
      return { dom, contentDOM: dom };
    },
  },
);
