import {
  approveRoles,
  approvedSentence,
  inboxAccessRequest,
  inboxJoinRequest,
  noAccessCopy,
  noAccessView,
} from "@/ui/app/access-request-state";
import { describe, expect, it } from "vitest";

const now = new Date("2026-11-13T12:00:00.000Z");
const item = (over: Record<string, unknown> = {}) =>
  ({
    id: "n1",
    kind: "access_request",
    read_at: null,
    created_at: "2026-11-13T10:00:00.000Z",
    page_id: "p1",
    page_title: "Roadmap",
    page_icon: null,
    actor_id: "kit",
    username: "kit",
    global_name: "Kit",
    avatar_url: null,
    payload_json: "{}",
    ...over,
  }) as any;

describe("the no-access screen", () => {
  it("starts with an offer to ask", () => {
    const copy = noAccessCopy(noAccessView(null), now);
    expect(copy.action).toBe("Request access");
    expect(copy.title).toBe("You don't have access to this page");
  });

  it("says a request is waiting, and when it was made", () => {
    const view = noAccessView({
      status: "pending",
      requestedAt: "2026-11-13T10:00:00.000Z",
      updatedAt: "2026-11-13T11:00:00.000Z",
    });
    expect(view).toEqual({ kind: "pending", requestedAt: "2026-11-13T10:00:00.000Z" });
    const copy = noAccessCopy(view, now);
    expect(copy.title).toBe("Request sent");
    expect(copy.description).toContain("2 hours ago");
    expect(copy.action).toBeNull();
  });

  it("is honest about a denied request and lets them ask again", () => {
    const copy = noAccessCopy(
      noAccessView({
        status: "denied",
        requestedAt: "2026-11-10T10:00:00.000Z",
        updatedAt: "2026-11-12T12:00:00.000Z",
      }),
      now,
    );
    expect(copy.title).toBe("Your request was denied");
    expect(copy.description).toContain("1 day ago");
    expect(copy.action).toBe("Ask again");
  });

  it("says plainly when nobody can approve", () => {
    const copy = noAccessCopy({ kind: "no_approvers" }, now);
    expect(copy.action).toBeNull();
    expect(copy.description).toContain("workspace owner");
  });
});

describe("approving", () => {
  it("offers full access to members but not to guests", () => {
    expect(approveRoles(false).map((r) => r.value)).toEqual(["full", "edit", "comment", "view"]);
    expect(approveRoles(true).map((r) => r.value)).toEqual(["edit", "comment", "view"]);
  });

  it("says what the person can do now", () => {
    expect(approvedSentence("Kit", "edit")).toBe("Kit can edit now");
    expect(approvedSentence("Kit", "full")).toBe("Kit has full access now");
  });
});

describe("inbox items", () => {
  const request = { id: "r1", status: "pending", message: null, guest: false };

  it("act only on a page request the server marked as answerable", () => {
    expect(inboxAccessRequest(item({ access_request: request }))).toEqual(request);
    expect(inboxAccessRequest(item())).toBeNull();
    expect(inboxAccessRequest(item({ kind: "mention", access_request: request }))).toBeNull();
  });

  it("tell a teamspace join request from a page request", () => {
    const join = { teamspaceId: "t1", role: "editor", member: false };
    const asked = item({
      page_id: null,
      payload_json: '{"teamspaceId":"t1","snippet":"Kit asked to join"}',
      join_request: join,
    });
    expect(inboxAccessRequest(asked)).toBeNull();
    expect(inboxJoinRequest(asked)).toEqual(join);
    expect(inboxJoinRequest(item({ join_request: join }))).toBeNull();
    expect(inboxJoinRequest(item({ page_id: null }))).toBeNull();
  });
});
