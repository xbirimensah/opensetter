/**
 * Shared read state: POST /api/inbox/conversations/[id]/read marks a
 * thread read or unread for the whole team, GET /api/inbox/unread-count
 * feeds the nav badge. Both stay inside the caller's active account.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  getCurrentWorkspaceContext: vi.fn(),
  countUnreadConversations: vi.fn(),
  prisma: {
    dmConversation: { findFirst: vi.fn(), updateMany: vi.fn() },
  },
}));

vi.mock("@/lib/workspace-access", () => ({
  getCurrentWorkspaceContext: mocks.getCurrentWorkspaceContext,
}));
vi.mock("@/lib/db/client", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/inbox/read-state", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/inbox/read-state")>()),
  countUnreadConversations: mocks.countUnreadConversations,
}));

import { POST } from "../app/api/inbox/conversations/[conversationId]/read/route";
import { GET } from "../app/api/inbox/unread-count/route";
import { parseContactFilter } from "@/lib/inbox/filters";

const NOW = new Date("2026-11-16T12:00:00Z");

function request(body: unknown) {
  return new NextRequest("http://localhost/api/inbox/conversations/c1/read", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const params = (conversationId = "c1") => ({ params: Promise.resolve({ conversationId }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mocks.getCurrentWorkspaceContext.mockResolvedValue({ workspaceId: "ws1", role: "MEMBER" });
  mocks.prisma.dmConversation.findFirst.mockResolvedValue({ id: "c1" });
  mocks.prisma.dmConversation.updateMany.mockResolvedValue({ count: 1 });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("POST /api/inbox/conversations/[conversationId]/read", () => {
  it("requires a session", async () => {
    mocks.getCurrentWorkspaceContext.mockResolvedValue(null);
    expect((await POST(request({}), params())).status).toBe(401);
    expect(mocks.prisma.dmConversation.updateMany).not.toHaveBeenCalled();
  });

  it("refuses malformed ids and bodies", async () => {
    expect((await POST(request({}), params("../x"))).status).toBe(400);
    expect((await POST(request("{"), params())).status).toBe(400);
    expect((await POST(request({ read: "yes" }), params())).status).toBe(400);
    expect((await POST(request({ seenUntil: "not a date" }), params())).status).toBe(400);
    expect(mocks.prisma.dmConversation.updateMany).not.toHaveBeenCalled();
  });

  it("404s for a conversation in another account", async () => {
    mocks.prisma.dmConversation.findFirst.mockResolvedValue(null);
    expect((await POST(request({}), params())).status).toBe(404);
    expect(mocks.prisma.dmConversation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "c1", instagramAccount: { workspaceId: "ws1" } } })
    );
    expect(mocks.prisma.dmConversation.updateMany).not.toHaveBeenCalled();
  });

  it("marks read up to the newest message the reader saw, never backwards", async () => {
    const res = await POST(request({ seenUntil: "2026-11-16T11:30:00.000Z" }), params());
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ read: true });
    const seen = new Date("2026-11-16T11:30:00.000Z");
    expect(mocks.prisma.dmConversation.updateMany).toHaveBeenCalledWith({
      where: { id: "c1", OR: [{ lastReadAt: null }, { lastReadAt: { lt: seen } }] },
      data: { lastReadAt: seen },
    });
  });

  it("marks read now when no point is given, and clamps future points to now", async () => {
    await POST(request({}), params());
    await POST(request({ seenUntil: "2030-01-01T00:00:00.000Z" }), params());
    for (const [call] of mocks.prisma.dmConversation.updateMany.mock.calls) {
      expect(call.data).toEqual({ lastReadAt: NOW });
    }
  });

  it("marks unread for everyone by clearing the read point", async () => {
    const res = await POST(request({ read: false }), params());
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ read: false });
    expect(mocks.prisma.dmConversation.updateMany).toHaveBeenCalledWith({
      where: { id: "c1" },
      data: { lastReadAt: null },
    });
  });
});

describe("GET /api/inbox/unread-count", () => {
  it("requires a session", async () => {
    mocks.getCurrentWorkspaceContext.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect(mocks.countUnreadConversations).not.toHaveBeenCalled();
  });

  it("counts only the active account", async () => {
    mocks.countUnreadConversations.mockResolvedValue(7);
    const res = await GET();
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ count: 7 });
    expect(mocks.countUnreadConversations).toHaveBeenCalledWith("ws1");
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("fails closed without leaking details", async () => {
    mocks.countUnreadConversations.mockRejectedValue(new Error("db down: secret dsn"));
    const res = await GET();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
  });
});

describe("inbox status filters", () => {
  it("accepts unread next to the existing states", () => {
    expect(parseContactFilter(new URLSearchParams("status=unread")).status).toBe("unread");
    expect(parseContactFilter(new URLSearchParams("status=needs_reply")).status).toBe("needs_reply");
    expect(parseContactFilter(new URLSearchParams("status=bogus")).status).toBeUndefined();
  });
});
