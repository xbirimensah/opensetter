/**
 * The whole Instagram connection against a real Postgres and a made-up Meta:
 * login, account picker, checks, live test, renewal, disconnect, reconnect.
 *
 * Runs only when ISOLATION_DATABASE_URL points at a scratch database with
 * the migrations applied. Never point it at production.
 */

import { createHmac } from "crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ALL_SCOPES, FakeMeta, PAGE_SCOPES, REQUIRED } from "./helpers/fake-meta";

const DB_URL = process.env.ISOLATION_DATABASE_URL;
const session = vi.hoisted(() => ({ userId: null as string | null, email: null as string | null, cookie: undefined as string | undefined }));
const redis = vi.hoisted(() => ({ incr: async (key: string): Promise<number> => key.length && 1 }));

vi.mock("@/lib/auth", () => ({
  getCurrentUserId: async () => session.userId,
  auth: async () => (session.userId ? { user: { id: session.userId, email: session.email } } : null),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "opensetter_workspace" && session.cookie ? { name, value: session.cookie } : undefined),
  }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/queue/client", async (original) => ({
  ...(await original<object>()),
  getDMQueue: () => ({ add: async () => ({}) }),
  getRedisConnection: () => ({ incr: (key: string) => redis.incr(key), expire: async () => 1 }),
}));
vi.mock("@/lib/ops/alerts", () => ({ sendOpsAlert: vi.fn(async () => {}) }));

const APP = "https://app.example.test";
const IG = "17840000000000001";

describe.skipIf(!DB_URL)("Instagram connection (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any;
  let meta: FakeMeta;
  let ids: Record<string, string>;

  function as(user: "owner" | "member" | "other", workspace: "ws" | "wsOther" = "ws") {
    session.userId = ids[user];
    session.email = `${user}@connect.test`;
    session.cookie = ids[workspace];
  }
  const post = (path: string, body: unknown) =>
    new NextRequest(APP + path, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });

  async function startLogin() {
    const { GET } = await import("@/app/api/instagram/connect/route");
    const response = await GET();
    const target = new URL(response.headers.get("location")!);
    return { target, state: target.searchParams.get("state")!, nonce: response.cookies.get("opensetter_ig_login")?.value ?? "" };
  }
  async function comeBack(query: Record<string, string>, nonce: string) {
    const { GET } = await import("@/app/api/instagram/callback/route");
    const url = `${APP}/api/instagram/callback?${new URLSearchParams(query)}`;
    const response = await GET(new NextRequest(url, { headers: { cookie: `opensetter_ig_login=${nonce}` } }));
    return new URL(response.headers.get("location")!);
  }
  async function login(code = "good") {
    const { state, nonce } = await startLogin();
    return comeBack({ code, state }, nonce);
  }
  async function account() {
    return prisma.instagramAccount.findUnique({ where: { instagramId: IG } });
  }
  async function connection() {
    const { GET } = await import("@/app/api/instagram/connection/route");
    return (await (await GET()).json()).data;
  }
  async function check(extra: object = {}) {
    const { POST } = await import("@/app/api/instagram/connection/route");
    return POST(post("/api/instagram/connection", { instagramAccountId: (await account()).id, ...extra }));
  }
  async function webhook(payload: object, secret = "test-app-secret") {
    const { POST } = await import("@/app/api/webhook/route");
    const body = JSON.stringify(payload);
    const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    return POST(new NextRequest(`${APP}/api/webhook`, { method: "POST", body, headers: { "x-hub-signature-256": signature } }));
  }
  const comment = { object: "instagram", entry: [{ id: IG, time: 1, changes: [{ field: "comments", value: { id: "c1", text: "hi", from: { id: "9", username: "fan" }, media: { id: "m1" } } }] }] };
  const message = { object: "instagram", entry: [{ id: IG, time: 1, messaging: [{ sender: { id: "9" }, recipient: { id: IG }, timestamp: 1, message: { mid: "mid1", text: "hi" } }] }] };

  beforeAll(async () => {
    process.env.DATABASE_URL = DB_URL;
    ({ prisma } = await import("@/lib/db/client"));
  });

  beforeEach(async () => {
    vi.stubEnv("NEXTAUTH_URL", APP);
    vi.stubEnv("NEXTAUTH_SECRET", "test-secret-with-enough-length");
    vi.stubEnv("ENCRYPTION_KEY", "a1".repeat(32));
    vi.stubEnv("CRON_SECRET", "test-cron-secret-long-enough");
    vi.stubEnv("META_APP_ID", "test-app-id");
    vi.stubEnv("META_LOGIN_CONFIG_ID", "test-config-id");
    vi.stubEnv("FACEBOOK_APP_SECRET", "test-app-secret");
    vi.stubEnv("OPENSETTER_OPERATOR_EMAILS", "other@connect.test");
    redis.incr = async () => 1;
    meta = new FakeMeta();
    vi.stubGlobal("fetch", meta.fetch);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await prisma.user.deleteMany({ where: { email: { endsWith: "@connect.test" } } });
    const user = (key: string) => prisma.user.create({ data: { email: `${key}@connect.test`, name: key } });
    const [owner, member, other] = await Promise.all([user("owner"), user("member"), user("other")]);
    const ws = await prisma.workspace.create({
      data: { name: "New", ownerId: owner.id, members: { create: [{ userId: owner.id, role: "OWNER" }, { userId: member.id, role: "MEMBER" }] } },
    });
    const wsOther = await prisma.workspace.create({
      data: { name: "Other", ownerId: other.id, members: { create: [{ userId: other.id, role: "OWNER" }] } },
    });
    ids = { owner: owner.id, member: member.id, other: other.id, ws: ws.id, wsOther: wsOther.id };
    as("owner");
  });

  afterAll(async () => {
    await prisma?.user.deleteMany({ where: { email: { endsWith: "@connect.test" } } });
    await prisma?.$disconnect();
  });

  it("connects the only shared account and stores the token encrypted", async () => {
    expect((await login()).searchParams.get("instagram")).toBe("connected");
    const row = await account();
    expect(row).toMatchObject({ workspaceId: ids.ws, username: "demo.shop", loginMethod: "unified", metaAppId: "test-app-id", webhookSubscribed: true, grantedScopes: ALL_SCOPES });
    expect(row.accessToken).not.toContain("EAA");
    expect(row.tokenExpiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(meta.subscriptions.get(IG)).toEqual(expect.arrayContaining(["comments", "messages", "messaging_postbacks"]));
    expect((await prisma.workspace.findUnique({ where: { id: ids.ws } })).name).toBe("@demo.shop");
  });

  it("subscribes the linked Page only when the Page permissions were given", async () => {
    meta.linkedPage = "500";
    await login();
    expect((await account()).facebookPageId).toBeNull();
    meta.scopes = [...ALL_SCOPES, ...PAGE_SCOPES];
    await login();
    expect((await account()).facebookPageId).toBe("500");
  });

  it("refuses a foreign browser, another person and a login without state", async () => {
    const { state, nonce } = await startLogin();
    expect((await comeBack({ code: "good", state }, "another-browser-nonce")).searchParams.get("instagram")).toBe("invalid");
    expect((await comeBack({ code: "good" }, nonce)).searchParams.get("instagram")).toBe("invalid");
    as("other", "wsOther");
    expect((await comeBack({ code: "good", state }, nonce)).searchParams.get("instagram")).toBe("invalid");
    expect(meta.calls).toEqual([]);
    expect(await account()).toBeNull();
  });

  it("lets only owners and admins connect, also when the role changed during the login", async () => {
    as("member");
    expect((await startLogin()).target.searchParams.get("instagram")).toBe("forbidden");
    as("owner");
    const { state, nonce } = await startLogin();
    await prisma.workspaceMember.updateMany({ where: { workspaceId: ids.ws, userId: ids.owner }, data: { role: "MEMBER" } });
    expect((await comeBack({ code: "good", state }, nonce)).searchParams.get("instagram")).toBe("forbidden");
  });

  it("explains a cancelled login, an unfinished setup and a failed code exchange", async () => {
    const { state, nonce } = await startLogin();
    expect((await comeBack({ state }, nonce)).searchParams.get("instagram")).toBe("denied");
    expect((await comeBack({ state, error: "access_denied" }, nonce)).searchParams.get("instagram")).toBe("denied");
    expect((await login("bad-code")).searchParams.get("instagram")).toBe("failed");
    const event = await prisma.operationalEvent.findFirst({ where: { workspaceId: ids.ws, source: "SYSTEM" } });
    expect(event.message).toContain("code_exchange");
    expect(event.message).not.toContain("test-app-secret");
    vi.stubEnv("META_LOGIN_CONFIG_ID", "");
    expect((await startLogin()).target.searchParams.get("instagram")).toBe("misconfigured");
  });

  it("explains missing permissions, no account and a personal account, and stores nothing", async () => {
    meta.scopes = REQUIRED.slice(0, 2);
    const missing = await login();
    expect(missing.searchParams.get("instagram")).toBe("missing_permissions");
    expect(missing.searchParams.get("missing")).toBe("instagram_manage_messages");
    meta.scopes = [...ALL_SCOPES];
    meta.professional = false;
    expect((await login()).searchParams.get("instagram")).toBe("not_professional");
    meta.accounts = [];
    expect((await login()).searchParams.get("instagram")).toBe("no_account");
    expect(await account()).toBeNull();
  });

  it("keeps the working access when a reconnect gives fewer permissions", async () => {
    await login();
    const before = (await account()).accessToken;
    meta.scopes = ["instagram_basic"];
    await login();
    expect((await account()).accessToken).toBe(before);
  });

  it("lets the person pick when several accounts were shared", async () => {
    meta.accounts.push({ id: "17840000000000002", username: "second" });
    const back = await login();
    expect(back.searchParams.get("instagram")).toBe("choose");
    const pendingId = back.searchParams.get("login")!;
    const pending = await prisma.pendingInstagramLogin.findUnique({ where: { id: pendingId } });
    expect(pending.accessToken).not.toContain("EAA");

    const route = await import("@/app/api/instagram/select/route");
    const list = () => route.GET(new NextRequest(`${APP}/api/instagram/select?login=${pendingId}`));
    expect((await (await list()).json()).data.accounts).toHaveLength(2);
    // Someone else cannot use the waiting login, not even to look at it.
    as("other", "wsOther");
    expect((await list()).status).toBe(410);
    expect((await route.POST(post("/api/instagram/select", { login: pendingId, instagramId: IG }))).status).toBe(410);
    as("owner");
    expect((await route.POST(post("/api/instagram/select", { login: pendingId, instagramId: "999" }))).status).toBe(410);
    const done = await route.POST(post("/api/instagram/select", { login: pendingId, instagramId: IG }));
    expect((await done.json()).data.status).toBe("connected");
    expect(await prisma.pendingInstagramLogin.count({ where: { id: pendingId } })).toBe(0);
    // A reconnect with both shared again goes straight to the known account.
    expect((await login()).searchParams.get("instagram")).toBe("connected");
  });

  it("never moves an account that belongs to another workspace", async () => {
    await login();
    as("other", "wsOther");
    expect((await login()).searchParams.get("instagram")).toBe("already_connected");
    expect((await account()).workspaceId).toBe(ids.ws);
  });

  it("adds one account only when two are picked at the same moment", async () => {
    meta.accounts.push({ id: "17840000000000002", username: "second" });
    const pendingId = (await login()).searchParams.get("login")!;
    const route = await import("@/app/api/instagram/select/route");
    await Promise.all(
      meta.accounts.map(({ id }) => route.POST(post("/api/instagram/select", { login: pendingId, instagramId: id })))
    );
    expect(await prisma.instagramAccount.count({ where: { workspaceId: ids.ws } })).toBe(1);
  });

  it("limits how often the check runs", async () => {
    await login();
    const counts = new Map<string, number>();
    redis.incr = async (key) => (counts.set(key, (counts.get(key) ?? 0) + 1), counts.get(key)!);
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) statuses.push((await check({ repair: true })).status);
    expect([...new Set(statuses.slice(0, 10)), statuses[10]]).toEqual([200, 429]);
  });

  it("turns green only after a live comment and a live message", async () => {
    await login();
    expect((await check()).status).toBe(200);
    expect((await connection()).accounts[0].state).toBe("waiting");
    expect((await webhook(comment, "wrong-secret")).status).not.toBe(200);
    expect((await connection()).accounts[0].headline).toBe("Connected, but not tested yet");
    await webhook(comment);
    expect((await connection()).accounts[0].headline).toBe("Comments arrive, messages not tested yet");
    await webhook(message);
    expect((await connection()).accounts[0].state).toBe("working");
  });

  it("finds switched off message access and repairs a lost subscription", async () => {
    await login();
    meta.messageAccess = false;
    meta.subscriptions.clear();
    const broken = (await (await check()).json()).data.account;
    const status = (id: string, from: { checks: Array<{ id: string; status: string }> }) => from.checks.find((item) => item.id === id)!.status;
    expect([status("messageAccess", broken), status("subscription", broken)]).toEqual(["problem", "problem"]);
    meta.messageAccess = true;
    const repaired = (await (await check({ repair: true })).json()).data.account;
    expect([status("messageAccess", repaired), status("subscription", repaired)]).toEqual(["ok", "waiting"]);
  });

  it("shows the Meta setup to the operator only and never a secret", async () => {
    await login();
    expect((await connection()).setup).toBeNull();
    as("other", "wsOther");
    const data = await connection();
    expect(data.setup.redirectUri).toBe(`${APP}/api/instagram/callback`);
    expect(data.accounts).toEqual([]);
    expect(JSON.stringify(data)).not.toContain("test-app-secret");
  });

  it("disconnects without deleting flows or chats, ignores later events, and reconnects the same data", async () => {
    await login();
    const { id } = await account();
    await prisma.flow.create({ data: { workspaceId: ids.ws, instagramAccountId: id, name: "Flow", graph: { startNodeId: "n", nodes: [] } } });
    await prisma.dmConversation.create({ data: { instagramAccountId: id, participantId: "9", participantUsername: "fan" } });
    const { POST } = await import("@/app/api/instagram/disconnect/route");

    as("member");
    expect((await POST(post("/api/instagram/disconnect", { instagramAccountId: id }))).status).toBe(403);
    as("owner");
    expect((await POST(post("/api/instagram/disconnect", { instagramAccountId: id }))).status).toBe(200);
    expect(await account()).toMatchObject({ accessToken: "", disconnectedAt: expect.any(Date) });
    expect(meta.subscriptions.has(IG)).toBe(false);
    expect((await connection()).accounts[0].state).toBe("disconnected");
    const events = await prisma.webhookEvent.count();
    expect((await webhook(message)).status).toBe(200);
    expect(await prisma.webhookEvent.count()).toBe(events);

    const { listConnectionAlerts } = await import("@/lib/instagram/connection-alerts");
    expect((await listConnectionAlerts(ids.ws))[0]).toContain("disconnected");

    await login();
    expect(await account()).toMatchObject({ id, disconnectedAt: null });
    expect(await prisma.flow.count({ where: { instagramAccountId: id } })).toBe(1);
    expect(await prisma.dmConversation.count({ where: { instagramAccountId: id } })).toBe(1);
  });

  it("deletes data only with the typed username", async () => {
    await login();
    const { id } = await account();
    const { POST } = await import("@/app/api/instagram/disconnect/route");
    const send = (body: object) => POST(post("/api/instagram/disconnect", { instagramAccountId: id, ...body }));
    expect((await send({ deleteData: true })).status).toBe(400);
    expect((await send({ deleteData: true, confirmUsername: "wrong" })).status).toBe(400);
    expect(await account()).not.toBeNull();
    await webhook(message);
    const stored = () => prisma.$queryRaw`SELECT id FROM "WebhookEvent" WHERE payload::text LIKE ${`%${IG}%`}`;
    expect((await stored()).length).toBeGreaterThan(0);
    expect((await send({ deleteData: true, confirmUsername: "@Demo.Shop" })).status).toBe(200);
    expect(await account()).toBeNull();
    expect(await stored()).toEqual([]);
    // Meta may keep sending when the unsubscribe failed.
    expect((await webhook(message)).status).toBe(200);
    expect(await stored()).toEqual([]);
  });

  it("renews before the end, warns when that fails, and clears the warning afterwards", async () => {
    await login();
    const soon = new Date(Date.now() + 5 * 24 * 3600 * 1000);
    await prisma.instagramAccount.update({ where: { instagramId: IG }, data: { tokenExpiresAt: soon } });
    const { GET } = await import("@/app/api/cron/refresh-tokens/route");
    const run = () => GET(new NextRequest(`${APP}/api/cron/refresh-tokens`, { headers: { authorization: "Bearer test-cron-secret-long-enough" } }));
    const { listConnectionAlerts } = await import("@/lib/instagram/connection-alerts");

    meta.canRenew = false;
    expect((await run()).status).toBe(200);
    expect((await account()).tokenRefreshFailedAt).not.toBeNull();
    expect((await listConnectionAlerts(ids.ws))[0]).toContain("could not be renewed");

    meta.canRenew = true;
    await run();
    const row = await account();
    expect(row.tokenRefreshFailedAt).toBeNull();
    expect(row.tokenExpiresAt.getTime()).toBeGreaterThan(Date.now() + 50 * 24 * 3600 * 1000);
  });

  it("does not nag accounts that were connected before this check existed", async () => {
    await prisma.instagramAccount.create({ data: { workspaceId: ids.ws, instagramId: IG, username: "old", accessToken: "enc" } });
    const { listConnectionAlerts } = await import("@/lib/instagram/connection-alerts");
    expect(await listConnectionAlerts(ids.ws)).toEqual([]);
  });
});
