/**
 * Hard isolation between accounts (workspaces), against a real Postgres.
 *
 * Seeds account A (owner "alice", Instagram @a) and account B (owner
 * "bob", Instagram @b), plus "olivia" who is a member of both. Then calls
 * the real route handlers as Bob with the switcher cookie forged to A and
 * with A's ids in the request (IDOR), and checks that nothing of A is read
 * or changed. Olivia proves the same routes do work once a user really
 * is a member and switches.
 *
 * Runs only when ISOLATION_DATABASE_URL points at a scratch database with
 * the migrations applied (it deletes and inserts rows). Never point it at
 * production.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const DB_URL = process.env.ISOLATION_DATABASE_URL;

const session = vi.hoisted(() => ({ userId: null as string | null, email: null as string | null, cookie: undefined as string | undefined }));

vi.mock("@/lib/auth", () => ({
  getCurrentUserId: async () => session.userId,
  auth: async () => (session.userId ? { user: { id: session.userId, email: session.email } } : null),
  getCurrentWorkspaceId: async () => {
    const { getCurrentWorkspaceContext } = await import("@/lib/workspace-access");
    return (await getCurrentWorkspaceContext())?.workspaceId ?? null;
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "opensetter_workspace" && session.cookie !== undefined ? { name, value: session.cookie } : undefined,
  }),
  headers: async () => new Headers(),
}));

type Ids = Record<string, string>;
const ids: Ids = {};

function as(userKey: "alice" | "bob" | "olivia", cookieWorkspace?: string) {
  session.userId = ids[userKey];
  session.email = `${userKey}@isolation.test`;
  session.cookie = cookieWorkspace;
}

function req(url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) {
  return new NextRequest(new URL(url, "https://app.test"), {
    method: init.method,
    body: init.body,
    headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
}

const params = <T extends Record<string, string>>(value: T) => ({ params: Promise.resolve(value) });

describe.skipIf(!DB_URL)("account isolation (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any;
  let bobApiKey = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DB_URL;
    // No network from these tests, Meta or otherwise.
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("network disabled in isolation tests");
    }));
    ({ prisma } = await import("@/lib/db/client"));

    await prisma.user.deleteMany({ where: { email: { endsWith: "@isolation.test" } } });

    const user = (key: string) => prisma.user.create({ data: { email: `${key}@isolation.test`, name: key } });
    const [alice, bob, olivia] = await Promise.all([user("alice"), user("bob"), user("olivia")]);
    Object.assign(ids, { alice: alice.id, bob: bob.id, olivia: olivia.id });

    const workspace = (name: string, ownerId: string, extra: Array<{ userId: string; role: string }>) =>
      prisma.workspace.create({
        data: { name, ownerId, members: { create: [{ userId: ownerId, role: "OWNER" }, ...extra] } },
      });
    const wsA = await workspace("@a", alice.id, [{ userId: olivia.id, role: "ADMIN" }]);
    const wsB = await workspace("@b", bob.id, [{ userId: olivia.id, role: "MEMBER" }]);
    ids.wsA = wsA.id;
    ids.wsB = wsB.id;

    const ig = (workspaceId: string, handle: string) =>
      prisma.instagramAccount.create({
        data: { workspaceId, instagramId: `iso_${handle}_${Date.now()}`, username: handle, accessToken: "enc" },
      });
    const igA = await ig(wsA.id, "a");
    const igB = await ig(wsB.id, "b");
    ids.igA = igA.id;
    ids.igB = igB.id;

    const flowA = await prisma.flow.create({
      data: {
        workspaceId: wsA.id,
        instagramAccountId: igA.id,
        name: "A secret flow",
        graph: { startNodeId: "n1", nodes: [] },
      },
    });
    ids.flowA = flowA.id;

    const convA = await prisma.dmConversation.create({
      data: { instagramAccountId: igA.id, participantId: "lead_of_a", participantUsername: "lead_of_a" },
    });
    ids.convA = convA.id;
    await prisma.dmConversation.create({
      data: { instagramAccountId: igB.id, participantId: "lead_of_b", participantUsername: "lead_of_b" },
    });

    const { generateApiKey } = await import("@/lib/integrations/api-keys");
    const keyA = generateApiKey();
    const apiKeyA = await prisma.apiKey.create({
      data: { workspaceId: wsA.id, name: "A key", prefix: keyA.prefix, keyHash: keyA.keyHash },
    });
    ids.apiKeyA = apiKeyA.id;
    const keyB = generateApiKey();
    await prisma.apiKey.create({ data: { workspaceId: wsB.id, name: "B key", prefix: keyB.prefix, keyHash: keyB.keyHash } });
    bobApiKey = keyB.key;

    const memberOliviaInA = await prisma.workspaceMember.findFirst({ where: { workspaceId: wsA.id, userId: olivia.id } });
    ids.memberOliviaInA = memberOliviaInA.id;
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.workspace.deleteMany({ where: { id: { in: [ids.wsA, ids.wsB].filter(Boolean) } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: "@isolation.test" } } });
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    session.userId = null;
    session.cookie = undefined;
  });

  it("resolves Bob to his own account even with the cookie forged to A", async () => {
    as("bob", ids.wsA);
    const { getCurrentWorkspaceContext } = await import("@/lib/workspace-access");
    expect((await getCurrentWorkspaceContext())?.workspaceId).toBe(ids.wsB);
  });

  it("refuses Bob switching to A", async () => {
    as("bob");
    const { POST } = await import("@/app/api/workspaces/active/route");
    const res = await POST(req("/api/workspaces/active", { method: "POST", body: JSON.stringify({ workspaceId: ids.wsA }) }));
    expect(res.status).toBe(404);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("lists only Bob's account in the switcher", async () => {
    as("bob", ids.wsA);
    const { GET } = await import("@/app/api/workspaces/route");
    const body = await (await GET()).json();
    expect(body.data.workspaces.map((w: { id: string }) => w.id)).toEqual([ids.wsB]);
    expect(body.data.activeWorkspaceId).toBe(ids.wsB);
  });

  it("does not let Bob read or delete A's flow by id", async () => {
    as("bob", ids.wsA);
    const route = await import("@/app/api/flows/[id]/route");
    expect((await route.GET(req(`/api/flows/${ids.flowA}`), params({ id: ids.flowA }))).status).toBe(404);
    expect((await route.DELETE(req(`/api/flows/${ids.flowA}`, { method: "DELETE" }), params({ id: ids.flowA }))).status).toBe(404);
    expect(await prisma.flow.count({ where: { id: ids.flowA } })).toBe(1);
  });

  it("does not list A's flows to Bob", async () => {
    as("bob", ids.wsA);
    const { GET } = await import("@/app/api/flows/route");
    const res = await GET(req("/api/flows"));
    expect(JSON.stringify(await res.json())).not.toContain(ids.flowA);
  });

  it("does not let Bob open A's conversation or contact by id", async () => {
    as("bob", ids.wsA);
    const conversation = await import("@/app/api/inbox/conversations/[conversationId]/route");
    const res = await conversation.GET(
      req(`/api/inbox/conversations/${ids.convA}?instagramAccountId=${ids.igA}`),
      params({ conversationId: ids.convA })
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(await res.json())).not.toContain("lead_of_a");

    const contact = await import("@/app/api/inbox/contacts/[conversationId]/route");
    const contactRes = await contact.GET(req(`/api/inbox/contacts/${ids.convA}`), params({ conversationId: ids.convA }));
    expect(contactRes.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(await contactRes.json())).not.toContain("lead_of_a");
  });

  it("does not let Bob list or export A's contacts", async () => {
    as("bob", ids.wsA);
    const list = await import("@/app/api/contacts/route");
    const listRes = await list.GET(req(`/api/contacts?instagramAccountId=${ids.igA}`));
    expect(JSON.stringify(await listRes.json())).not.toContain("lead_of_a");

    const exportRoute = await import("@/app/api/contacts/export/route");
    const exportRes = await exportRoute.GET(req(`/api/contacts/export?instagramAccountId=${ids.igA}`));
    expect(exportRes.status).toBe(400);
    expect(await exportRes.text()).not.toContain("lead_of_a");

    // His own account still exports his own contacts, and only those.
    const own = await exportRoute.GET(req(`/api/contacts/export?instagramAccountId=${ids.igB}`));
    const csv = await own.text();
    expect(own.status).toBe(200);
    expect(csv).toContain("lead_of_b");
    expect(csv).not.toContain("lead_of_a");
  });

  it("does not let Bob disconnect A's Instagram", async () => {
    as("bob", ids.wsA);
    const { POST } = await import("@/app/api/instagram/disconnect/route");
    const res = await POST(req("/api/instagram/disconnect", { method: "POST", body: JSON.stringify({ instagramAccountId: ids.igA }) }));
    expect(res.status).toBe(404);
    expect(await prisma.instagramAccount.count({ where: { id: ids.igA } })).toBe(1);
  });

  it("does not let Bob change roles in, remove people from, or invite into A", async () => {
    as("bob", ids.wsA);
    const route = await import("@/app/api/workspace/members/route");
    const patch = await route.PATCH(req("/api/workspace/members", { method: "PATCH", body: JSON.stringify({ memberId: ids.memberOliviaInA, role: "MEMBER" }) }));
    expect(patch.status).toBe(400);
    const del = await route.DELETE(req("/api/workspace/members", { method: "DELETE", body: JSON.stringify({ memberId: ids.memberOliviaInA }) }));
    expect(del.status).toBe(400);
    const member = await prisma.workspaceMember.findUnique({ where: { id: ids.memberOliviaInA } });
    expect(member?.role).toBe("ADMIN");

    // An invite Bob sends lands in his own account, never A.
    const post = await route.POST(req("/api/workspace/members", { method: "POST", body: JSON.stringify({ email: "new@isolation.test", role: "MEMBER" }) }));
    expect(post.status).toBe(200);
    const invites = await prisma.workspaceInvitation.findMany({ where: { email: "new@isolation.test" } });
    expect(invites.map((i: { workspaceId: string }) => i.workspaceId)).toEqual([ids.wsB]);
  });

  it("does not show Bob A's team", async () => {
    as("bob", ids.wsA);
    const { GET } = await import("@/app/api/workspace/members/route");
    const body = JSON.stringify(await (await GET()).json());
    expect(body).not.toContain("alice@isolation.test");
  });

  it("does not let Bob revoke A's API key", async () => {
    as("bob", ids.wsA);
    const { DELETE } = await import("@/app/api/integrations/api-keys/[id]/route");
    const res = await DELETE(req(`/api/integrations/api-keys/${ids.apiKeyA}`, { method: "DELETE" }), params({ id: ids.apiKeyA }));
    expect(res.status).toBe(404);
    const key = await prisma.apiKey.findUnique({ where: { id: ids.apiKeyA } });
    expect(key?.revokedAt).toBeNull();
  });

  it("does not let B's API key start A's flow (/api/v1)", async () => {
    session.userId = null;
    const { POST } = await import("@/app/api/v1/flows/start/route");
    const res = await POST(
      req("/api/v1/flows/start", {
        method: "POST",
        headers: { Authorization: `Bearer ${bobApiKey}` },
        body: JSON.stringify({ flowId: ids.flowA, contact: { username: "lead_of_a" } }),
      })
    );
    expect(res.status).toBe(404);
  });

  it("renames only the account Bob is really in", async () => {
    as("bob", ids.wsA);
    const { PATCH } = await import("@/app/api/workspaces/route");
    expect((await PATCH(req("/api/workspaces", { method: "PATCH", body: JSON.stringify({ name: "@b renamed" }) }))).status).toBe(200);
    expect((await prisma.workspace.findUnique({ where: { id: ids.wsA } })).name).toBe("@a");
    expect((await prisma.workspace.findUnique({ where: { id: ids.wsB } })).name).toBe("@b renamed");
  });

  it("follows the switch for a real member of both (Olivia)", async () => {
    const route = await import("@/app/api/flows/[id]/route");

    as("olivia", ids.wsA);
    expect((await route.GET(req(`/api/flows/${ids.flowA}`), params({ id: ids.flowA }))).status).toBe(200);

    // Same person, switched to B: A's flow is out of reach.
    as("olivia", ids.wsB);
    expect((await route.GET(req(`/api/flows/${ids.flowA}`), params({ id: ids.flowA }))).status).toBe(404);

    // Her role follows the account: ADMIN in A, MEMBER in B.
    const { getCurrentWorkspaceContext } = await import("@/lib/workspace-access");
    expect((await getCurrentWorkspaceContext())?.role).toBe("MEMBER");
    as("olivia", ids.wsA);
    expect((await getCurrentWorkspaceContext())?.role).toBe("ADMIN");
  });

  it("removing Olivia from A cuts her off from A immediately, even with A in her cookie", async () => {
    as("alice", ids.wsA);
    const members = await import("@/app/api/workspace/members/route");
    const res = await members.DELETE(req("/api/workspace/members", { method: "DELETE", body: JSON.stringify({ memberId: ids.memberOliviaInA }) }));
    expect(res.status).toBe(200);

    as("olivia", ids.wsA);
    const { getCurrentWorkspaceContext } = await import("@/lib/workspace-access");
    expect((await getCurrentWorkspaceContext())?.workspaceId).toBe(ids.wsB);
    const route = await import("@/app/api/flows/[id]/route");
    expect((await route.GET(req(`/api/flows/${ids.flowA}`), params({ id: ids.flowA }))).status).toBe(404);
  });

  it("keeps one Instagram account per account: a second, different one is refused", async () => {
    const { canConnectInstagramAccount } = await import("@/lib/instagram-accounts");
    expect(await canConnectInstagramAccount({ workspaceId: ids.wsA, instagramId: "iso_other_new" })).toMatchObject({
      allowed: false,
      reason: "one_per_account",
    });
    const igA = await prisma.instagramAccount.findUnique({ where: { id: ids.igA } });
    expect(await canConnectInstagramAccount({ workspaceId: ids.wsA, instagramId: igA.instagramId })).toMatchObject({ allowed: true });
    expect(await canConnectInstagramAccount({ workspaceId: ids.wsB, instagramId: igA.instagramId })).toMatchObject({
      allowed: false,
      reason: "already_connected",
    });
  });
});
