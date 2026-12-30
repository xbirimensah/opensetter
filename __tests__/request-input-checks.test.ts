import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const db = vi.hoisted(() => ({
  automation: { findMany: vi.fn(async () => []), create: vi.fn() },
  flowLink: { findUnique: vi.fn() },
  flowEvent: { create: vi.fn(async () => ({})) },
  dmConversation: { findFirst: vi.fn(async () => null), findUnique: vi.fn(async () => ({ id: "x" })) },
}));
vi.mock("@/lib/db/client", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ getCurrentWorkspaceId: async () => "ws1" }));
vi.mock("@/lib/workspace-access", () => ({
  getCurrentWorkspaceContext: async () => ({ workspaceId: "ws1", userId: "u1", role: "OWNER" }),
  canManageWorkspace: () => true,
}));
vi.mock("@/lib/instagram-accounts", () => ({
  getWorkspaceInstagramAccount: async () => ({ id: "acc1", instagramId: "ig1", accessToken: "enc" }),
}));
vi.mock("@/lib/meta/oauth", () => ({ decryptToken: () => "IGtoken" }));
vi.mock("@/lib/ops/health-checks", () => ({ runHealthChecks: async () => ({ healthy: true, checks: { secret: 1 } }) }));

const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [] })));
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("ids placed into Graph API paths", () => {
  const BAD = ["1/accounts", "..", "../me", "1?fields=x", "1#x", "1%2Fx", "1\\x", ""];

  it("refuses ids that would change the path before any request", async () => {
    const meta = await import("@/lib/meta/client");
    for (const id of BAD) {
      await expect(meta.getConversationMessages("IGtoken", id)).rejects.toThrow("Invalid id");
      await expect(meta.getRecentMediaComments("IGtoken", id, 0)).rejects.toThrow("Invalid id");
      await expect(meta.getMediaComments("IGtoken", id)).rejects.toThrow("Invalid id");
      await expect(meta.getMediaInsights("IGtoken", id, ["reach"])).rejects.toThrow("Invalid id");
      await expect(meta.sendCommentReply("IGtoken", id, "hi")).rejects.toThrow("Invalid id");
    }
    expect(fetchMock).not.toHaveBeenCalled();
    await meta.getMediaComments("IGtoken", "17900000000000001");
    await meta.getConversationMessages("IGtoken", "aWdfZAG06MTpJR01lc3NhZA==");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("answers 400 on the conversation route", async () => {
    const { GET } = await import("@/app/api/instagram/conversations/[id]/route");
    const res = await GET(new NextRequest("http://localhost/x"), { params: Promise.resolve({ id: "../me" }) });
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("campaign import", () => {
  const importOne = async (over: Record<string, unknown>) => {
    const { POST } = await import("@/app/api/automations/import/route");
    return POST(
      new NextRequest("http://localhost/api/automations/import", {
        method: "POST",
        body: JSON.stringify({
          instagramAccountId: "acc1",
          campaigns: [{ postId: "179", keywords: ["go"], dmMessage: "hi", ...over }],
        }),
      })
    );
  };

  it("accepts only Instagram post links and plain media ids", async () => {
    expect((await importOne({ postUrl: "javascript:alert(1)" })).status).toBe(400);
    expect((await importOne({ postUrl: "https://evil.example/p/1" })).status).toBe(400);
    expect((await importOne({ postId: "1/accounts" })).status).toBe(400);
    expect(db.automation.create).not.toHaveBeenCalled();
    expect((await importOne({ postUrl: "https://www.instagram.com/p/abc/" })).status).toBe(200);
    expect((await importOne({ postId: "180", postUrl: "" })).status).toBe(200);
  });
});

describe("flow link clicks", () => {
  it("attributes a click only to a conversation of the flow's own account", async () => {
    db.flowLink.findUnique.mockResolvedValue({
      flowId: "f1", nodeId: "n1", buttonId: "b1", url: "https://example.com/", flow: { instagramAccountId: "acc1" },
    });
    const { GET } = await import("@/app/f/[slug]/route");
    const c = "c".repeat(25);
    const res = await GET(new NextRequest(`http://localhost/f/s?c=${c}`), { params: Promise.resolve({ slug: "s" }) });
    expect(res.status).toBe(302);
    expect(db.dmConversation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: c, instagramAccountId: "acc1" } })
    );
    expect(db.flowEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ conversationId: null }) });
  });
});

describe("health token", () => {
  it("answers without details when the token has other bytes", async () => {
    vi.stubEnv("HEALTH_TOKEN", "abcd");
    const { GET } = await import("@/app/api/health/route");
    const res = await GET(new Request("https://app.test/api/health", {
      headers: { host: "app.test", "cf-connecting-ip": "203.0.113.9", "x-health-token": "abc\u00e9" },
    }));
    expect(await res.json()).toEqual({ status: "ok" });
  });
});
