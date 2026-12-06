import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE,
  type TestEnv,
  installTestEnv,
  rows,
  seedMembership,
  seedPage,
  seedTeamspace,
  seedUser,
  seedWorkspace,
} from "./support/harness";

vi.mock("next/headers", () => import("./support/next-headers"));

const { setEnvOverride } = await import("@/server/cf");
const { extractBlockIndex } = await import("@/server/durable-objects/yjs-blocks");
const { MAX_PAGE_REMINDERS, mentionKey, reminderStatements } = await import(
  "@/server/reminders/extract"
);
const { REMINDER_RUN_LIMIT, selectDueReminders, sendInlineReminders } = await import(
  "@/server/reminders"
);
const { sendDueReminders } = await import("@/server/cron");
const { defaultPrefs, setPrefs } = await import("@/server/db/queries/notifications");
const { deletePagePermanently } = await import("@/server/db/queries/pages");

const A = DEFAULT_WORKSPACE;
const B = "ws-b";
const NOW = Date.parse("2026-09-30T12:00:00.000Z");
const HOUR = 3_600_000;
const DAY = 86_400_000;
const at = (offset: number) => new Date(NOW + offset).toISOString();

let env: TestEnv;

const dateMention = (props: Record<string, unknown>) => ({
  type: "mention",
  props: { kind: "date", id: "", label: "", url: "", ...props },
});

const block = (id: string, content: unknown[]) => ({
  id,
  type: "paragraph",
  props: {},
  content,
  children: [],
});

const remind = (userId: string, reminder: string, date = "2026-09-30") =>
  dateMention({ date, reminder, remindUser: userId });

const todo = (id: string, checked: boolean, content: unknown[], children: unknown[] = []) => ({
  id,
  type: "checkListItem",
  props: { checked },
  content,
  children,
});

async function indexPage(pageId: string, blocks: any[]) {
  const reminders: any[] = [];
  extractBlockIndex(blocks, reminders);
  await env.DB.batch(reminderStatements(env.DB, pageId, reminders));
  return reminders;
}

const stored = (pageId: string) =>
  rows<{
    block_id: string;
    mention_key: string;
    user_id: string;
    remind_at: string;
    workspace_id: string;
    sent_at: string | null;
  }>(env, "SELECT * FROM page_reminders WHERE page_id = ? ORDER BY block_id, mention_key", [
    pageId,
  ]);

const notificationsFor = (userId: string) =>
  rows<{ workspace_id: string; page_id: string; payload_json: string }>(
    env,
    "SELECT * FROM notifications WHERE user_id = ? AND kind = 'date_reminder'",
    [userId],
  );

async function seedDue(
  pageId: string,
  userId: string,
  remindAt: string,
  workspaceId = A,
  key = `${pageId}-${userId}-${remindAt}`,
) {
  await env.DB.prepare(
    "INSERT INTO page_reminders (page_id, block_id, mention_key, user_id, remind_at, workspace_id, sent_at) VALUES (?, 'b1', ?, ?, ?, ?, NULL)",
  )
    .bind(pageId, key, userId, remindAt, workspaceId)
    .run();
  return key;
}

const digest = async (userId: string) =>
  (await env.CACHE.get(`digest:${userId}`, "json")) as { kind: string; snippet: string }[] | null;

beforeEach(async () => {
  env = installTestEnv();
  setEnvOverride(env);
  await seedWorkspace(env, B, { slug: "bravo" });
  await seedUser(env, "ann", "owner");
  await seedUser(env, "abe", "member");
  await seedMembership(env, B, "abe", "member");
  await seedUser(env, "bea", "owner", { workspaceId: B });
  await seedTeamspace(env, "a-open", { access: "open" });
  await seedTeamspace(env, "b-open", { access: "open", workspaceId: B });
  await seedPage(env, "a-page", { teamspaceId: "a-open", title: "Roadmap", createdBy: "ann" });
  await seedPage(env, "a-secret", { createdBy: "ann", title: "Hidden plan" });
  await seedPage(env, "b-page", {
    teamspaceId: "b-open",
    workspaceId: B,
    title: "Bravo launch",
    createdBy: "bea",
  });
});

afterEach(() => {
  setEnvOverride(env);
  vi.restoreAllMocks();
});

describe("reminder extraction", () => {
  it("only collects date mentions that carry a reminder and a user", () => {
    const reminders: any[] = [];
    extractBlockIndex(
      [
        block("b1", [
          remind("abe", "2026-10-01T09:00:00.000Z"),
          dateMention({ date: "2026-10-02", reminder: "2026-10-02T09:00:00.000Z" }),
          dateMention({ date: "2026-10-03", reminder: "", remindUser: "abe" }),
          dateMention({ date: "2026-10-04", reminder: "nonsense", remindUser: "abe" }),
          { type: "mention", props: { kind: "user", id: "abe", reminder: "2026-10-01T09:00:00Z" } },
        ]),
      ],
      reminders,
    );
    expect(reminders).toHaveLength(1);
    expect(reminders[0]).toMatchObject({
      blockId: "b1",
      userId: "abe",
      remindAt: "2026-10-01T09:00:00.000Z",
    });
  });

  it("finds mentions in nested blocks and table cells without a second walk", () => {
    const reminders: any[] = [];
    const entries = extractBlockIndex(
      [
        {
          ...block("parent", []),
          children: [block("child", [remind("abe", at(HOUR))])],
        },
        {
          id: "table",
          type: "table",
          props: {},
          content: {
            type: "tableContent",
            rows: [{ cells: [[remind("ann", at(2 * HOUR))]] }],
          },
          children: [],
        },
      ] as any,
      reminders,
    );
    expect(reminders.map((r) => r.blockId).sort()).toEqual(["child", "table"]);
    expect(entries).toBeDefined();
  });

  it("derives a stable key from block, date, reminder and user", () => {
    const base = mentionKey("b1", "2026-10-01", "2026-10-01T09:00:00.000Z", "abe");
    expect(mentionKey("b1", "2026-10-01", "2026-10-01T09:00:00.000Z", "abe")).toBe(base);
    for (const other of [
      mentionKey("b2", "2026-10-01", "2026-10-01T09:00:00.000Z", "abe"),
      mentionKey("b1", "2026-10-02", "2026-10-01T09:00:00.000Z", "abe"),
      mentionKey("b1", "2026-10-01", "2026-10-01T10:00:00.000Z", "abe"),
      mentionKey("b1", "2026-10-01", "2026-10-01T09:00:00.000Z", "ann"),
    ])
      expect(other).not.toBe(base);
  });

  it("collapses identical mentions and caps the reminders kept per page", () => {
    const same = remind("abe", at(HOUR));
    const reminders: any[] = [];
    extractBlockIndex([block("b1", [same, same])], reminders);
    expect(reminders).toHaveLength(1);

    const many: any[] = [];
    extractBlockIndex(
      [
        block(
          "b1",
          Array.from({ length: 80 }, (_, i) => remind("abe", at(i * HOUR))),
        ),
      ],
      many,
    );
    expect(many).toHaveLength(MAX_PAGE_REMINDERS);
  });

  it("skips the reminders of a ticked to-do, not its nested blocks or open ones", () => {
    const reminders: any[] = [];
    const entries = extractBlockIndex(
      [
        todo(
          "done",
          true,
          [remind("abe", at(HOUR)), { type: "mention", props: { kind: "page", id: "a-page" } }],
          [block("child", [remind("ann", at(HOUR))])],
        ),
        todo("open", false, [remind("abe", at(2 * HOUR))]),
      ] as any,
      reminders,
    );
    expect(reminders.map((r) => r.blockId).sort()).toEqual(["child", "open"]);
    // A done to-do still links to the pages it mentions.
    expect(entries.map((e) => e.blockId)).toContain("done:a-page");
  });

  it("leaves the block index output unchanged", () => {
    const blocks = [block("b1", [remind("abe", at(HOUR))])] as any;
    expect(extractBlockIndex(blocks, [])).toEqual(extractBlockIndex(blocks));
  });
});

describe("reminder indexing", () => {
  it("adds rows scoped to the page's workspace", async () => {
    await indexPage("a-page", [block("b1", [remind("abe", at(HOUR))])]);
    await indexPage("b-page", [block("b9", [remind("bea", at(HOUR))])]);
    const a = await stored("a-page");
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ user_id: "abe", workspace_id: A, sent_at: null });
    expect((await stored("b-page"))[0]).toMatchObject({ user_id: "bea", workspace_id: B });
  });

  it("keeps sent_at for an unchanged mention across saves", async () => {
    const blocks = [block("b1", [remind("abe", at(-HOUR))])];
    await indexPage("a-page", blocks);
    await env.DB.prepare("UPDATE page_reminders SET sent_at = ?").bind(at(0)).run();
    await indexPage("a-page", blocks);
    expect((await stored("a-page"))[0]!.sent_at).toBe(at(0));
  });

  it("replaces the row when the time changes and resets sent_at", async () => {
    await indexPage("a-page", [block("b1", [remind("abe", at(-HOUR))])]);
    await env.DB.prepare("UPDATE page_reminders SET sent_at = ?").bind(at(0)).run();
    await indexPage("a-page", [block("b1", [remind("abe", at(HOUR))])]);
    const list = await stored("a-page");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ remind_at: at(HOUR), sent_at: null });
  });

  it("removes the row when the mention or its reminder goes away", async () => {
    await indexPage("a-page", [
      block("b1", [remind("abe", at(HOUR)), remind("ann", at(2 * HOUR))]),
    ]);
    expect(await stored("a-page")).toHaveLength(2);
    await indexPage("a-page", [block("b1", [remind("abe", at(HOUR))])]);
    expect((await stored("a-page")).map((r) => r.user_id)).toEqual(["abe"]);
    await indexPage("a-page", [
      block("b1", [dateMention({ date: "2026-09-30", reminder: "", remindUser: "" })]),
    ]);
    expect(await stored("a-page")).toHaveLength(0);
  });

  it("drops the row when the to-do is ticked and brings it back when unticked", async () => {
    const mention = remind("abe", at(HOUR));
    await indexPage("a-page", [todo("t1", false, [mention])]);
    expect(await stored("a-page")).toHaveLength(1);
    await indexPage("a-page", [todo("t1", true, [mention])]);
    expect(await stored("a-page")).toHaveLength(0);
    await indexPage("a-page", [todo("t1", false, [mention])]);
    expect(await stored("a-page")).toEqual([
      expect.objectContaining({ block_id: "t1", remind_at: at(HOUR), sent_at: null }),
    ]);
  });

  it("does not touch other pages when one is saved", async () => {
    await indexPage("a-page", [block("b1", [remind("abe", at(HOUR))])]);
    await indexPage("a-secret", [block("b1", [remind("ann", at(HOUR))])]);
    await indexPage("a-secret", [block("b1", [])]);
    expect(await stored("a-page")).toHaveLength(1);
    expect(await stored("a-secret")).toHaveLength(0);
  });

  it("writes nothing for a page that does not exist", async () => {
    await indexPage("ghost", [block("b1", [remind("abe", at(HOUR))])]);
    expect(await stored("ghost")).toHaveLength(0);
  });

  it("removes the rows when the page is deleted permanently", async () => {
    await indexPage("a-page", [block("b1", [remind("abe", at(HOUR))])]);
    await deletePagePermanently("a-page");
    expect(await stored("a-page")).toHaveLength(0);
  });
});

describe("due selection", () => {
  it("selects unsent reminders due within the last two days only", async () => {
    await seedDue("a-page", "abe", at(-HOUR));
    await seedDue("a-page", "abe", at(-47 * HOUR));
    await seedDue("a-page", "abe", at(-49 * HOUR));
    await seedDue("a-page", "abe", at(HOUR));
    const sent = await seedDue("a-page", "abe", at(-2 * HOUR));
    await env.DB.prepare("UPDATE page_reminders SET sent_at = ? WHERE mention_key = ?")
      .bind(at(-HOUR), sent)
      .run();
    const due = await selectDueReminders(NOW);
    expect(due.map((r) => r.remind_at).sort()).toEqual([at(-47 * HOUR), at(-HOUR)]);
  });

  it("caps a run at 500 and leaves the rest for the next one", async () => {
    const statements = Array.from({ length: REMINDER_RUN_LIMIT + 20 }, (_, i) =>
      env.DB.prepare(
        "INSERT INTO page_reminders (page_id, block_id, mention_key, user_id, remind_at, workspace_id) VALUES ('a-page', 'b', ?, 'abe', ?, ?)",
      ).bind(`k${i}`, at(-HOUR - i), A),
    );
    await env.DB.batch(statements);
    expect(await selectDueReminders(NOW)).toHaveLength(REMINDER_RUN_LIMIT);
    await sendInlineReminders(NOW);
    expect(await selectDueReminders(NOW)).toHaveLength(20);
  });

  it("ignores archived pages and inactive workspaces", async () => {
    await seedDue("a-page", "abe", at(-HOUR), A, "live");
    await seedDue("a-secret", "ann", at(-HOUR), A, "archived");
    await env.DB.prepare("UPDATE pages SET archived = 1 WHERE id = 'a-secret'").run();
    await seedDue("b-page", "bea", at(-HOUR), B, "suspended");
    await env.DB.prepare("UPDATE workspace SET status = 'suspended' WHERE id = ?").bind(B).run();
    expect((await selectDueReminders(NOW)).map((r) => r.mention_key)).toEqual(["live"]);
  });
});

describe("sending", () => {
  it("creates an in-app notification with the page title and date", async () => {
    await seedDue("a-page", "abe", at(-HOUR));
    expect(await sendInlineReminders(NOW)).toBe(1);
    const list = await notificationsFor("abe");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ workspace_id: A, page_id: "a-page" });
    expect(JSON.parse(list[0]!.payload_json)).toMatchObject({
      pageTitle: "Roadmap",
      date: at(-HOUR),
    });
    expect((await stored("a-page"))[0]!.sent_at).toBe(at(0));
  });

  it("does not send twice on the next run", async () => {
    await seedDue("a-page", "abe", at(-HOUR));
    await sendInlineReminders(NOW);
    await sendInlineReminders(NOW + HOUR);
    expect(await notificationsFor("abe")).toHaveLength(1);
  });

  it("does not double send when a run failed before marking sent_at", async () => {
    await seedDue("a-page", "abe", at(-HOUR));
    await sendInlineReminders(NOW);
    await env.DB.prepare("UPDATE page_reminders SET sent_at = NULL").run();
    await sendInlineReminders(NOW + HOUR);
    expect(await notificationsFor("abe")).toHaveLength(1);
    expect((await stored("a-page"))[0]!.sent_at).not.toBeNull();
  });

  it("respects the in-app notification preference", async () => {
    await setPrefs("abe", { ...defaultPrefs(), inApp: { date_reminder: false } });
    await seedDue("a-page", "abe", at(-HOUR));
    await sendInlineReminders(NOW);
    expect(await notificationsFor("abe")).toHaveLength(0);
    expect((await stored("a-page"))[0]!.sent_at).not.toBeNull();
  });

  it("skips users who are no longer active members", async () => {
    await seedDue("a-page", "abe", at(-HOUR));
    await seedMembership(env, A, "abe", "member", "removed");
    expect(await sendInlineReminders(NOW)).toBe(0);
    expect(await notificationsFor("abe")).toHaveLength(0);
    expect((await stored("a-page"))[0]!.sent_at).not.toBeNull();
  });

  it("skips users who can no longer view the page", async () => {
    await seedDue("a-secret", "abe", at(-HOUR), A, "hidden");
    await seedDue("a-page", "abe", at(-HOUR), A, "visible");
    expect(await sendInlineReminders(NOW)).toBe(1);
    const list = await notificationsFor("abe");
    expect(list.map((n) => n.page_id)).toEqual(["a-page"]);
    expect((await stored("a-secret"))[0]!.sent_at).not.toBeNull();
  });

  it("only reminds people who can edit the page", async () => {
    await env.DB.prepare(
      "INSERT INTO page_shares (page_id, subject_type, subject_id, role, created_at, updated_at) VALUES ('a-secret', 'user', 'abe', 'view', '2026', '2026')",
    ).run();
    await seedDue("a-secret", "abe", at(-HOUR), A, "view-only");
    await sendInlineReminders(NOW);
    expect(await notificationsFor("abe")).toHaveLength(0);
  });

  it("stops reminding once view access is revoked between save and send", async () => {
    await seedDue("a-page", "abe", at(-HOUR));
    await env.DB.prepare("UPDATE teamspaces SET access = 'private' WHERE id = 'a-open'").run();
    await sendInlineReminders(NOW);
    expect(await notificationsFor("abe")).toHaveLength(0);
  });

  it("keeps workspaces apart", async () => {
    await seedDue("a-page", "abe", at(-HOUR), A, "in-a");
    await seedDue("b-page", "abe", at(-HOUR), B, "in-b");
    await seedDue("b-page", "ann", at(-HOUR), B, "ann-not-in-b");
    await sendInlineReminders(NOW);
    const list = await notificationsFor("abe");
    expect(list.map((n) => [n.page_id, n.workspace_id]).sort()).toEqual([
      ["a-page", A],
      ["b-page", B],
    ]);
    expect(await notificationsFor("ann")).toHaveLength(0);
  });

  it("does not treat a reminder stamped for another workspace as deliverable", async () => {
    await seedDue("b-page", "bea", at(-HOUR), A, "mismatch");
    expect(await selectDueReminders(NOW)).toHaveLength(0);
    expect(await sendInlineReminders(NOW)).toBe(0);
  });

  it("queues a Discord DM only when the user opted in", async () => {
    await setPrefs("abe", {
      ...defaultPrefs(),
      discordDmEnabled: true,
      discordDm: { ...defaultPrefs().discordDm, date_reminder: true },
    });
    await seedDue("a-page", "abe", at(-HOUR), A, "k1");
    await seedDue("a-page", "ann", at(-HOUR), A, "k2");
    await sendInlineReminders(NOW);
    expect(await digest("abe")).toEqual([
      expect.objectContaining({ kind: "date_reminder", snippet: "Roadmap" }),
    ]);
    expect(await digest("ann")).toBeNull();
  });

  it("does not queue a DM while the master switch is off", async () => {
    await setPrefs("abe", {
      ...defaultPrefs(),
      discordDmEnabled: false,
      discordDm: { ...defaultPrefs().discordDm, date_reminder: true },
    });
    await seedDue("a-page", "abe", at(-HOUR));
    await sendInlineReminders(NOW);
    expect(await digest("abe")).toBeNull();
    expect(await notificationsFor("abe")).toHaveLength(1);
  });

  it("does not remind about a to-do that was ticked off", async () => {
    await indexPage("a-page", [todo("t1", false, [remind("abe", at(-HOUR))])]);
    await indexPage("a-page", [todo("t1", true, [remind("abe", at(-HOUR))])]);
    expect(await sendInlineReminders(NOW)).toBe(0);
    expect(await notificationsFor("abe")).toHaveLength(0);
  });

  it("does not send again after a fired to-do is ticked and unticked", async () => {
    const open = [todo("t1", false, [remind("abe", at(-HOUR))])];
    await indexPage("a-page", open);
    expect(await sendInlineReminders(NOW)).toBe(1);
    await indexPage("a-page", [todo("t1", true, [remind("abe", at(-HOUR))])]);
    await indexPage("a-page", open);
    expect((await stored("a-page"))[0]!.sent_at).toBeNull();
    expect(await sendInlineReminders(NOW + HOUR)).toBe(0);
    expect(await notificationsFor("abe")).toHaveLength(1);
    expect((await stored("a-page"))[0]!.sent_at).not.toBeNull();
  });

  it("still reminds once a to-do ticked before it fired is unticked", async () => {
    const open = [todo("t1", false, [remind("abe", at(-HOUR))])];
    await indexPage("a-page", [todo("t1", true, [remind("abe", at(-HOUR))])]);
    await indexPage("a-page", open);
    expect(await sendInlineReminders(NOW)).toBe(1);
  });

  it("runs from the hourly reminder sweep", async () => {
    await seedDue("a-page", "abe", new Date(Date.now() - HOUR).toISOString());
    expect(await sendDueReminders()).toBe(1);
    expect(await notificationsFor("abe")).toHaveLength(1);
  });
});
