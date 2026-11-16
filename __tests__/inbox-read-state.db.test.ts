/**
 * Unread and unanswered against a real Postgres: the raw SQL behind the
 * nav badge and the list markers, and that neither leaks across accounts.
 *
 * Account C (owner "carol") and account D (owner "dave"). Dave forges the
 * switcher cookie to C and sends C's ids; he must only ever see D.
 *
 * Runs only when ISOLATION_DATABASE_URL points at a scratch database with
 * the migrations applied (it deletes and inserts rows). Never point it at
 * production.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const DB_URL = process.env.ISOLATION_DATABASE_URL;

const session = vi.hoisted(() => ({ userId: null as string | null, cookie: undefined as string | undefined }));

vi.mock("@/lib/auth", () => ({
  getCurrentUserId: async () => session.userId,
  auth: async () => (session.userId ? { user: { id: session.userId } } : null),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "opensetter_workspace" && session.cookie !== undefined ? { name, value: session.cookie } : undefined,
  }),
  headers: async () => new Headers(),
}));

const ids: Record<string, string> = {};
const EMAIL_DOMAIN = "@unread.test";

function as(userKey: "carol" | "dave", cookieWorkspace?: string) {
  session.userId = ids[userKey];
  session.cookie = cookieWorkspace;
}

function req(url: string, init: { method?: string; body?: string } = {}) {
  return new NextRequest(new URL(url, "https://app.test"), {
    method: init.method,
    body: init.body,
    headers: { "Content-Type": "application/json" },
  });
}

const params = (conversationId: string) => ({ params: Promise.resolve({ conversationId }) });
const t = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000);

describe.skipIf(!DB_URL)("inbox read state (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any;

  beforeAll(async () => {
    process.env.DATABASE_URL = DB_URL;
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("network disabled in database tests");
    }));
    ({ prisma } = await import("@/lib/db/client"));
    await prisma.user.deleteMany({ where: { email: { endsWith: EMAIL_DOMAIN } } });

    const user = (key: string) => prisma.user.create({ data: { email: `${key}${EMAIL_DOMAIN}`, name: key } });
    const [carol, dave] = await Promise.all([user("carol"), user("dave")]);
    Object.assign(ids, { carol: carol.id, dave: dave.id });

    const workspace = (name: string, ownerId: string) =>
      prisma.workspace.create({ data: { name, ownerId, members: { create: [{ userId: ownerId, role: "OWNER" }] } } });
    const wsC = await workspace("@c", carol.id);
    const wsD = await workspace("@d", dave.id);
    Object.assign(ids, { wsC: wsC.id, wsD: wsD.id });

    const ig = (workspaceId: string, handle: string) =>
      prisma.instagramAccount.create({
        data: { workspaceId, instagramId: `unread_${handle}_${Date.now()}`, username: handle, accessToken: "enc" },
      });
    const igC = await ig(wsC.id, "c");
    const igD = await ig(wsD.id, "d");
    Object.assign(ids, { igC: igC.id, igD: igD.id });

    let mid = 0;
    const conversation = async (
      key: string,
      instagramAccountId: string,
      lastReadAt: Date | null,
      messages: Array<{ dir: "IN" | "OUT"; hoursAgo: number; deleted?: boolean; source?: string }>
    ) => {
      const row = await prisma.dmConversation.create({
        data: { instagramAccountId, participantId: key, participantUsername: key, lastReadAt },
      });
      ids[key] = row.id;
      for (const m of messages) {
        await prisma.dmMessage.create({
          data: {
            conversationId: row.id,
            mid: `unread_mid_${Date.now()}_${mid++}`,
            direction: m.dir,
            source: m.source ?? (m.dir === "IN" ? "PARTICIPANT" : "HUMAN"),
            text: m.deleted ? "" : "hi",
            kind: m.deleted ? "deleted" : "text",
            deletedAt: m.deleted ? new Date() : null,
            sentAt: t(m.hoursAgo),
          },
        });
      }
    };

    // C: two unread, one read, one outbound-only, one whose only inbound was deleted.
    await conversation("c_new_since_read", igC.id, t(5), [
      { dir: "OUT", hoursAgo: 6 },
      { dir: "IN", hoursAgo: 3 }, // after the read point
    ]);
    await conversation("c_never_opened", igC.id, null, [
      { dir: "IN", hoursAgo: 22 },
      { dir: "IN", hoursAgo: 21 },
    ]);
    await conversation("c_read_ai_answered", igC.id, t(1), [
      { dir: "IN", hoursAgo: 2 },
      { dir: "OUT", hoursAgo: 1.5, source: "AI" },
    ]);
    await conversation("c_outbound_only", igC.id, null, [{ dir: "OUT", hoursAgo: 4 }]);
    await conversation("c_deleted_inbound", igC.id, null, [{ dir: "IN", hoursAgo: 4, deleted: true }]);

    // D: one unread thread.
    await conversation("d_unread", igD.id, null, [{ dir: "IN", hoursAgo: 1 }]);
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.workspace.deleteMany({ where: { id: { in: [ids.wsC, ids.wsD].filter(Boolean) } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: EMAIL_DOMAIN } } });
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    session.userId = null;
    session.cookie = undefined;
  });

  it("counts unread threads per account", async () => {
    const { countUnreadConversations } = await import("@/lib/inbox/read-state");
    expect(await countUnreadConversations(ids.wsC)).toBe(2);
    expect(await countUnreadConversations(ids.wsD)).toBe(1);
  });

  it("gives Dave his own count even with the cookie forged to C", async () => {
    as("dave", ids.wsC);
    const { GET } = await import("@/app/api/inbox/unread-count/route");
    expect((await (await GET()).json()).data.count).toBe(1);
  });

  it("marks list rows unread and unanswered", async () => {
    as("carol");
    const { GET } = await import("@/app/api/inbox/conversations/route");
    const body = await (await GET(req(`/api/inbox/conversations?instagramAccountId=${ids.igC}`))).json();
    const byName = Object.fromEntries(
      body.data.conversations.map((c: { contact: { username: string } }) => [c.contact.username, c])
    );
    expect(byName.c_new_since_read.unread).toBe(true);
    expect(byName.c_never_opened.unread).toBe(true);
    expect(byName.c_read_ai_answered.unread).toBe(false);
    expect(byName.c_outbound_only.unread).toBe(false);

    // Waiting since the first unanswered message, window from the newest.
    const since = new Date(byName.c_never_opened.unanswered.since).getTime();
    expect(Math.abs(since - t(22).getTime())).toBeLessThan(60_000);
    const lastInbound = new Date(byName.c_never_opened.unanswered.lastInboundAt).getTime();
    expect(Math.abs(lastInbound - t(21).getTime())).toBeLessThan(60_000);
    expect(byName.c_new_since_read.unanswered).not.toBeNull();
    expect(byName.c_read_ai_answered.unanswered).toBeNull();
    expect(byName.c_outbound_only.unanswered).toBeNull();
    expect(byName.c_deleted_inbound.unanswered).toBeNull();
  });

  it("filters to unread and to unanswered", async () => {
    as("carol");
    const { GET } = await import("@/app/api/inbox/conversations/route");
    const names = async (status: string) =>
      (
        await (await GET(req(`/api/inbox/conversations?instagramAccountId=${ids.igC}&status=${status}`))).json()
      ).data.conversations
        .map((c: { contact: { username: string } }) => c.contact.username)
        .sort();
    expect(await names("unread")).toEqual(["c_never_opened", "c_new_since_read"]);
    expect(await names("needs_reply")).toEqual(["c_never_opened", "c_new_since_read"]);
  });

  it("does not let Dave mark C's thread read or unread", async () => {
    as("dave", ids.wsC);
    const { POST } = await import("@/app/api/inbox/conversations/[conversationId]/read/route");
    const before = await prisma.dmConversation.findUnique({ where: { id: ids.c_read_ai_answered } });
    for (const body of [{}, { read: false }]) {
      const res = await POST(
        req(`/api/inbox/conversations/${ids.c_read_ai_answered}/read`, { method: "POST", body: JSON.stringify(body) }),
        params(ids.c_read_ai_answered)
      );
      expect(res.status).toBe(404);
    }
    const after = await prisma.dmConversation.findUnique({ where: { id: ids.c_read_ai_answered } });
    expect(after.lastReadAt?.getTime()).toBe(before.lastReadAt?.getTime());
  });

  it("lets the team mark a thread read and unread again", async () => {
    as("carol");
    const { POST } = await import("@/app/api/inbox/conversations/[conversationId]/read/route");
    const { countUnreadConversations } = await import("@/lib/inbox/read-state");
    const id = ids.c_never_opened;
    const post = (body: unknown) =>
      POST(req(`/api/inbox/conversations/${id}/read`, { method: "POST", body: JSON.stringify(body) }), params(id));

    // Seen only up to the older message: the newer one stays unread.
    expect((await post({ seenUntil: t(22).toISOString() })).status).toBe(200);
    expect(await countUnreadConversations(ids.wsC)).toBe(2);

    expect((await post({})).status).toBe(200);
    expect(await countUnreadConversations(ids.wsC)).toBe(1);

    expect((await post({ read: false })).status).toBe(200);
    expect(await countUnreadConversations(ids.wsC)).toBe(2);
  });
});
