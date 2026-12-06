import { validTimezone } from "@/server/ai/agents/schedule";
import { agentInputSchema } from "@/server/ai/agents/store";
import { AGENT_TEMPLATES } from "@/ui/ai/agents/templates";
import { describe, expect, it } from "vitest";

describe("the starter gallery", () => {
  it("has unique ids and names", () => {
    expect(new Set(AGENT_TEMPLATES.map((t) => t.id)).size).toBe(AGENT_TEMPLATES.length);
    expect(new Set(AGENT_TEMPLATES.map((t) => t.name)).size).toBe(AGENT_TEMPLATES.length);
  });

  for (const template of AGENT_TEMPLATES) {
    describe(template.name, () => {
      const agent = template.build();

      it("is something the server would save once its database is chosen", () => {
        const triggers = agent.triggers.map((t) =>
          "databaseId" in t && !t.databaseId ? { ...t, databaseId: "db-1" } : t,
        );
        const parsed = agentInputSchema.safeParse({ ...agent, triggers });
        expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
      });

      it("only schedules in a time zone the server knows", () => {
        for (const t of agent.triggers)
          if (t.type === "schedule") expect(validTimezone(t.timezone)).toBe(true);
      });

      it("has tools for what its instructions do", () => {
        const { toolsets } = agent.config;
        const says = (re: RegExp) => re.test(agent.instructions);
        // Instructions that make or add to a page need the page tools; rows need the row tools;
        // a message to the person who set it up needs messaging.
        if (says(/\bcreate one page|add a short “Triage note”|add a short summary/i))
          expect(toolsets).toContain("write_pages");
        if (says(/set its Category|add each action item as a row/i))
          expect(toolsets).toContain("write_databases");
        if (says(/send the person who set you up/i)) expect(toolsets).toContain("messages");
        expect(toolsets).toEqual(expect.arrayContaining(["search", "read"]));
      });

      it("watches rows only with a trigger that can say which database", () => {
        const watching = agent.triggers.filter(
          (t) => t.type === "row_created" || t.type === "row_updated",
        );
        // The wording “when a row is added” needs the trigger that sends it.
        if (/when a row is added/i.test(agent.instructions))
          expect(watching.length).toBeGreaterThan(0);
      });
    });
  }

  it("includes the digest, meeting-notes and triage agents", () => {
    const ids = AGENT_TEMPLATES.map((t) => t.id);
    expect(ids).toEqual(expect.arrayContaining(["digest", "actions", "triage"]));
    const actions = AGENT_TEMPLATES.find((t) => t.id === "actions")!.build();
    expect(actions.triggers[0]?.type).toBe("row_updated");
    expect(actions.config.toolsets).toEqual(
      expect.arrayContaining(["write_pages", "write_databases"]),
    );
  });
});
