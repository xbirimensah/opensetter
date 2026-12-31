/**
 * What a person set up in a workspace ends with their right to manage it:
 * API keys are revoked and webhooks paused, in the same transaction as the
 * membership change. Real route handlers against a scratch Postgres
 * (ISOLATION_DATABASE_URL, migrations applied). Never point it at production.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const DB_URL = process.env.ISOLATION_DATABASE_URL;
const session = vi.hoisted(() => ({ userId: null as string | null, email: undefined as string | undefined, cookie: undefined as string | undefined }));
vi.mock("@/lib/auth", () => ({
  getCurrentUserId: async () => session.userId,
  auth: async () => (session.userId ? { user: { id: session.userId, email: session.email } } : null),
}));
vi.mock("@/lib/login-throttle", () => ({ registerAttempt: async () => true }));
vi.mock("@/lib/workspace-invite-email", () => ({ sendInviteEmail: async () => true }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (session.cookie ? { name, value: session.cookie } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/meta/oauth", () => ({ encryptToken: (v: string) => `enc:${v}`, decryptToken: (v: string) => v.slice(4) }));

const DOMAIN = "@member-integrations.test";
const req = (method: string, body: unknown) =>
  new NextRequest("https://app.test/x", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe.skipIf(!DB_URL)("integrations of someone who stops managing a workspace", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any;
  let owner: string, admin: string, other: string, ws: string, ws2: string, adminMember: string;

  const as = (userId: string, workspace = ws) => {
    session.userId = userId;
    session.cookie = workspace;
  };
  const createKey = async (name: string) => {
    const { POST } = await import("@/app/api/integrations/api-keys/route");
    return POST(req("POST", { name }));
  };
  const createHook = async (url: string) => {
    const { POST } = await import("@/app/api/integrations/webhooks/route");
    const res = await POST(req("POST", { url, events: ["contact.email_captured"] }));
    return (await res.json()).data.endpoint.id as string;
  };
  const patchHook = async (id: string, body: unknown) => {
    const { PATCH } = await import("@/app/api/integrations/webhooks/[id]/route");
    return PATCH(req("PATCH", body), { params: Promise.resolve({ id }) });
  };
  const members = () => import("@/app/api/workspace/members/route");
  const invite = async (name: string) => (await members()).POST(req("POST", { email: `${name}${DOMAIN}`, role: "MEMBER" }));
  const invitation = (name: string, workspaceId = ws) =>
    prisma.workspaceInvitation.findUnique({ where: { workspaceId_email: { workspaceId, email: `${name}${DOMAIN}` } } });
  const accept = async (token: string) => {
    const { POST } = await import("@/app/api/workspace/invitations/accept/route");
    return POST(req("POST", { token }));
  };
  const signInAs = async (name: string) => {
    const user = await prisma.user.create({ data: { email: `${name}${DOMAIN}`, name } });
    [session.userId, session.email] = [user.id, user.email];
    return user;
  };
  const remove = async () => (await members()).DELETE(req("DELETE", { memberId: adminMember }));
  const demote = async () => (await members()).PATCH(req("PATCH", { memberId: adminMember, role: "MEMBER" }));
  const liveKeys = async () =>
    (await prisma.apiKey.findMany({ where: { workspaceId: { in: [ws, ws2] }, revokedAt: null }, orderBy: { name: "asc" } })).map(
      (k: { name: string }) => k.name
    );
  const isActive = async (id: string) => (await prisma.webhookEndpoint.findUnique({ where: { id } })).isActive;
  const clean = async () => {
    await prisma.workspace.deleteMany({ where: { owner: { email: { endsWith: DOMAIN } } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = DB_URL;
    ({ prisma } = await import("@/lib/db/client"));
  });
  afterAll(async () => {
    if (prisma) await clean();
  });

  beforeEach(async () => {
    await clean();
    const user = async (key: string) => (await prisma.user.create({ data: { email: `${key}${DOMAIN}`, name: key } })).id;
    [owner, admin, other] = [await user("owner"), await user("admin"), await user("other")];
    const workspace = async (name: string) =>
      (
        await prisma.workspace.create({
          data: {
            name,
            ownerId: owner,
            members: {
              create: [
                { userId: owner, role: "OWNER" },
                { userId: admin, role: "ADMIN" },
                { userId: other, role: "ADMIN" },
              ],
            },
          },
        })
      ).id;
    [ws, ws2] = [await workspace("one"), await workspace("two")];
    adminMember = (await prisma.workspaceMember.findFirst({ where: { workspaceId: ws, userId: admin } })).id;
  });

  for (const [label, change] of [
    ["removal", remove],
    ["demotion to member", demote],
  ] as const) {
    it(`${label} revokes their keys and pauses their webhooks here, and nothing else`, async () => {
      as(admin);
      const secret = (await (await createKey("admin-here")).json()).data.secret as string;
      const hook = await createHook("https://admin.example.com/x");
      as(admin, ws2);
      await createKey("admin-elsewhere");
      const hookElsewhere = await createHook("https://admin.example.com/y");
      as(other);
      await createKey("other-here");
      const hookOther = await createHook("https://other.example.com/x");
      const { authenticateApiRequest } = await import("@/lib/integrations/api-keys");
      const call = () => authenticateApiRequest(new Request("https://app.test/api/v1/x", { headers: { Authorization: `Bearer ${secret}` } }));
      expect((await call()).ok).toBe(true);

      as(owner);
      expect((await change()).status).toBe(200);

      expect((await call()).ok).toBe(false);
      expect(await liveKeys()).toEqual(["admin-elsewhere", "other-here"]);
      expect([await isActive(hook), await isActive(hookElsewhere), await isActive(hookOther)]).toEqual([false, true, true]);

      const events = await prisma.operationalEvent.findMany({ where: { workspaceId: ws, source: "AUDIT" } });
      const find = (message: string) => events.filter((e: { message: string }) => e.message === message);
      const key = await prisma.apiKey.findFirst({ where: { workspaceId: ws, name: "admin-here" } });
      expect(find("api_keys.revoked").map((e: { payload: unknown }) => e.payload)).toEqual([
        expect.objectContaining({ actorUserId: owner, keyId: key.id, createdByUserId: admin }),
      ]);
      expect(find("webhooks.endpoint_paused").map((e: { payload: unknown }) => e.payload)).toEqual([
        expect.objectContaining({ actorUserId: owner, endpointId: hook, setByUserId: admin }),
      ]);
      expect(JSON.stringify(events)).not.toContain(secret);
    });
  }

  it("keeps the keys of someone whose new role may still manage", async () => {
    as(admin);
    await createKey("admin-here");
    as(owner);
    const { PATCH } = await members();
    expect((await PATCH(req("PATCH", { memberId: adminMember, role: "ADMIN" }))).status).toBe(200);
    expect(await liveKeys()).toEqual(["admin-here"]);
  });

  it("does not bring keys back when the person is promoted again", async () => {
    as(admin);
    await createKey("admin-here");
    as(owner);
    await demote();
    const { PATCH } = await members();
    await PATCH(req("PATCH", { memberId: adminMember, role: "ADMIN" }));
    expect(await liveKeys()).toEqual([]);
  });

  it("follows whoever last changed a webhook's address, not edits that keep it", async () => {
    as(other);
    const taken = await createHook("https://other.example.com/x");
    as(admin);
    const kept = await createHook("https://admin.example.com/x");
    await patchHook(taken, { url: "https://admin.example.com/taken" });
    as(other);
    await patchHook(kept, { url: "https://admin.example.com/x", events: ["flow.completed"] });
    as(owner);
    await remove();
    expect([await isActive(taken), await isActive(kept)]).toEqual([false, false]);
  });

  it("changes neither the membership nor the keys when one of them fails", async () => {
    as(admin);
    await createKey("admin-here");
    await prisma.$executeRawUnsafe(
      `CREATE OR REPLACE FUNCTION refuse_revoke() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$`
    );
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER refuse_revoke BEFORE UPDATE OF "revokedAt" ON "ApiKey" FOR EACH ROW EXECUTE FUNCTION refuse_revoke()`
    );
    try {
      as(owner);
      await expect(remove()).rejects.toThrow();
      await expect(demote()).rejects.toThrow();
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER refuse_revoke ON "ApiKey"`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION refuse_revoke()`);
    }
    expect((await prisma.workspaceMember.findUnique({ where: { id: adminMember } }))?.role).toBe("ADMIN");
    expect(await liveKeys()).toEqual(["admin-here"]);
  });

  it("refuses keys and webhook changes that overlap with the removal", async () => {
    as(admin);
    const hook = await createHook("https://admin.example.com/x");
    const { POST: postHook } = await import("@/app/api/integrations/webhooks/route");
    const pending: Array<Promise<Response>> = [];
    await prisma.$transaction(async (tx: typeof prisma) => {
      await tx.workspaceMember.delete({ where: { id: adminMember } });
      await tx.webhookEndpoint.updateMany({ where: { workspaceId: ws }, data: { isActive: false } });
      // They still see the old membership and pass the first check.
      pending.push(
        createKey("late"),
        postHook(req("POST", { url: "https://admin.example.com/late", events: ["flow.completed"] })),
        patchHook(hook, { isActive: true })
      );
      const early = await Promise.race([
        Promise.any(pending),
        new Promise((resolve) => setTimeout(() => resolve("all waiting"), 400)),
      ]);
      // Past the first check and held by the lock, not turned away by it.
      expect(early).toBe("all waiting");
    });
    expect((await Promise.all(pending)).map((res) => res.status)).toEqual([403, 403, 403]);
    expect(await liveKeys()).toEqual([]);
    expect(await prisma.webhookEndpoint.count({ where: { workspaceId: ws, isActive: true } })).toBe(0);
  });

  it("can't be held up by someone who keeps writing", async () => {
    as(admin);
    const hook = await createHook("https://admin.example.com/x");
    const { writeAsManager } = await import("@/lib/integrations/member-access");
    let running = true;
    const loops = Array.from({ length: 12 }, async () => {
      const end = Date.now() + 8_000;
      while (running && Date.now() < end) {
        await writeAsManager({ workspaceId: ws, userId: admin }, (tx) =>
          tx.webhookEndpoint.updateMany({ where: { id: hook }, data: { events: ["flow.completed"] } })
        ).catch(() => null);
      }
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    as(owner);
    const status = await remove().then((res) => res.status, () => "failed");
    running = false;
    await Promise.all(loops);
    expect(status).toBe(200);
    expect(await isActive(hook)).toBe(false);
  }, 20_000);

  it("keeps a webhook with the person whose address wins a race", async () => {
    as(other);
    const hook = await createHook("https://admin.example.com/x");
    let pending: Promise<Response> | undefined;
    await prisma.$transaction(async (tx: typeof prisma) => {
      await tx.webhookEndpoint.update({ where: { id: hook }, data: { url: "https://other.example.com/new", urlSetById: other } });
      as(admin);
      pending = patchHook(hook, { url: "https://admin.example.com/x" });
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect((await pending)?.status).toBe(200);
    as(owner);
    await remove();
    expect(await isActive(hook)).toBe(false);
  });

  it("ends them when an accepted invitation lowers the role, and only then", async () => {
    const { joinWorkspace } = await import("@/lib/workspace-join");
    const inviteAs = (role: string) =>
      prisma.workspaceInvitation.upsert({
        where: { workspaceId_email: { workspaceId: ws, email: `admin${DOMAIN}` } },
        create: { workspaceId: ws, email: `admin${DOMAIN}`, role, token: `t-${ws}`, invitedByUserId: owner, expiresAt: new Date(Date.now() + 60_000) },
        update: { role, status: "PENDING" },
      });
    as(admin);
    await createKey("admin-here");
    await joinWorkspace(await inviteAs("ADMIN"), admin);
    expect(await liveKeys()).toEqual(["admin-here"]);
    await joinWorkspace(await inviteAs("MEMBER"), admin);
    expect(await liveKeys()).toEqual([]);
    expect((await prisma.workspaceMember.findUnique({ where: { id: adminMember } })).role).toBe("MEMBER");
    expect((await prisma.workspaceInvitation.findFirst({ where: { workspaceId: ws } })).status).toBe("ACCEPTED");
  });

  it("the migration credits existing webhooks to whoever last saved their address", async () => {
    const { readFileSync } = await import("fs");
    const sql = readFileSync("prisma/migrations/20261231000000_webhook_url_set_by/migration.sql", "utf8");
    as(other);
    const hook = await createHook("https://other.example.com/x");
    as(admin);
    await patchHook(hook, { url: "https://admin.example.com/x" });
    const unknown = await createHook("https://admin.example.com/y");
    await prisma.webhookEndpoint.updateMany({ where: { workspaceId: ws }, data: { urlSetById: null } });
    await prisma.operationalEvent.deleteMany({ where: { workspaceId: ws, payload: { path: ["endpointId"], equals: unknown } } });
    await prisma.$executeRawUnsafe(sql.slice(sql.indexOf("UPDATE")));
    const setBy = async (id: string) => (await prisma.webhookEndpoint.findUnique({ where: { id } })).urlSetById;
    expect([await setBy(hook), await setBy(unknown)]).toEqual([admin, null]);
    expect(await isActive(hook)).toBe(true);
  });

  for (const [label, change] of [
    ["removal", remove],
    ["demotion to member", demote],
  ] as const) {
    it(`${label} cancels the invitations they sent here, and no others`, async () => {
      as(admin);
      await invite("guest");
      as(admin, ws2);
      await invite("guest");
      as(other);
      await invite("guest-of-other");
      as(admin);
      await invite("taken-over");
      as(other);
      await invite("taken-over");
      const { token, id } = await invitation("guest");
      as(owner);
      expect((await change()).status).toBe(200);

      const statuses = await Promise.all([
        invitation("guest"),
        invitation("guest", ws2),
        invitation("guest-of-other"),
        invitation("taken-over"),
      ]);
      expect(statuses.map((row) => row.status)).toEqual(["REVOKED", "PENDING", "PENDING", "PENDING"]);
      const events = await prisma.operationalEvent.findMany({ where: { workspaceId: ws, message: "workspace.invitation_revoked" } });
      expect(events.map((e: { payload: unknown }) => e.payload)).toEqual([
        expect.objectContaining({ actorUserId: owner, invitationId: id, invitedByUserId: admin }),
      ]);
      expect(JSON.stringify(events)).not.toContain(token);

      const guest = await signInAs("guest");
      expect((await accept(token)).status).toBe(404);
      expect(await prisma.workspaceMember.count({ where: { workspaceId: ws, userId: guest.id } })).toBe(0);
      const { acceptPendingInvitationsForUser } = await import("@/lib/workspace");
      await acceptPendingInvitationsForUser(guest.id, guest.email);
      const joined = await prisma.workspaceMember.findMany({ where: { userId: guest.id } });
      expect(joined.map((m: { workspaceId: string }) => m.workspaceId)).toEqual([ws2]);
    });
  }

  it("refuses an acceptance that overlaps with the cancellation, by link and on sign-in", async () => {
    as(admin);
    await invite("guest");
    const { token } = await invitation("guest");
    const guest = await signInAs("guest");
    const { acceptPendingInvitationsForUser } = await import("@/lib/workspace");
    let byLink: Promise<Response> | undefined;
    let onSignIn: Promise<void> | undefined;
    await prisma.$transaction(async (tx: typeof prisma) => {
      const { endIntegrationsOf } = await import("@/lib/integrations/member-access");
      await tx.workspaceMember.delete({ where: { id: adminMember } });
      await endIntegrationsOf(tx, ws, admin);
      // Both still read the invitation as pending.
      byLink = accept(token);
      onSignIn = acceptPendingInvitationsForUser(guest.id, guest.email);
      const early = await Promise.race([
        Promise.any([byLink, onSignIn.then(() => "joined")]),
        new Promise((resolve) => setTimeout(() => resolve("all waiting"), 400)),
      ]);
      expect(early).toBe("all waiting");
    });
    expect((await byLink)?.status).toBe(404);
    await onSignIn;
    expect(await prisma.workspaceMember.count({ where: { userId: guest.id } })).toBe(0);
    expect((await invitation("guest")).status).toBe("REVOKED");
  });

  it("cancels their invitations when an accepted invitation lowers their role", async () => {
    as(admin);
    await invite("guest");
    const { email } = await prisma.user.findUniqueOrThrow({ where: { id: admin } });
    const lowering = await prisma.workspaceInvitation.create({
      data: { workspaceId: ws, email, role: "MEMBER", token: `lower-${ws}`, invitedByUserId: owner, expiresAt: new Date(Date.now() + 60_000) },
    });
    const { joinWorkspace } = await import("@/lib/workspace-join");
    expect(await joinWorkspace(lowering, admin)).toBe(true);
    expect((await invitation("guest")).status).toBe("REVOKED");
  });

  it("refuses an invitation that overlaps with the removal of its sender", async () => {
    as(admin);
    let pending: Promise<Response> | undefined;
    await prisma.$transaction(async (tx: typeof prisma) => {
      await tx.workspaceMember.delete({ where: { id: adminMember } });
      pending = invite("late");
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect((await pending)?.status).toBe(403);
    expect(await invitation("late")).toBeNull();
  });

  it("does not accept a link that a newer invitation replaced meanwhile", async () => {
    as(admin);
    await invite("guest");
    const stale = await invitation("guest");
    await invite("guest");
    const guest = await prisma.user.create({ data: { email: `guest${DOMAIN}` } });
    const { joinWorkspace } = await import("@/lib/workspace-join");
    expect(await joinWorkspace(stale, guest.id)).toBe(false);
    expect(await joinWorkspace(await invitation("guest"), guest.id)).toBe(true);
    expect(await joinWorkspace(await invitation("guest"), guest.id)).toBe(false);
  });

  it("lists outside addresses by host only, for managers only", async () => {
    const account = await prisma.instagramAccount.create({
      data: { workspaceId: ws, instagramId: `mi_${ws}`, username: "x", accessToken: "enc" },
    });
    const flow = (name: string, status: string, url?: string) =>
      prisma.flow.create({
        data: {
          workspaceId: ws,
          instagramAccountId: account.id,
          name,
          status,
          graph: {
            startNodeId: "a",
            nodes: url ? [{ id: "a", type: "action", actions: [{ id: "w", type: "webhook", url, headers: { Authorization: "secret-header" } }] }] : [],
          },
        },
      });
    await flow("Draft one", "DRAFT", "https://draft.example.com/x");
    await flow("Live one", "ACTIVE", "https://user:secret-pass@hooks.example.com/secret-path?key=secret-query");
    await flow("Harmless", "ACTIVE");
    const oddGraphs = [{}, { nodes: {} }, { nodes: [null, { type: "action" }, { type: "action", actions: [null] }] }];
    for (const graph of oddGraphs) {
      await prisma.flow.create({ data: { workspaceId: ws, instagramAccountId: account.id, name: "Odd", status: "ACTIVE", graph } });
    }
    await prisma.aiProviderCredential.createMany({
      data: [
        { workspaceId: ws, provider: "openai-compatible", encryptedKey: "secret-key", keyFingerprint: "fp", baseUrl: "https://ai.example.com/secret-path/v1" },
        { workspaceId: ws, provider: "anthropic", encryptedKey: "secret-key", keyFingerprint: "fp", baseUrl: "https://api.anthropic.com" },
        { workspaceId: ws, provider: "openai", encryptedKey: "secret-key", keyFingerprint: "fp", baseUrl: "https://api.openai.com/v1" },
      ],
    });
    const { GET } = await members();
    as(owner);
    const { data } = await (await GET()).json();
    expect(data.outsideAddresses).toEqual({
      flows: [
        { name: "Live one", active: true, hosts: ["hooks.example.com"] },
        { name: "Draft one", active: false, hosts: ["draft.example.com"] },
      ],
      aiHosts: ["ai.example.com"],
    });
    expect(JSON.stringify(data)).not.toContain("secret");
    await prisma.workspaceMember.updateMany({ where: { workspaceId: ws, userId: other }, data: { role: "MEMBER" } });
    as(other);
    expect(JSON.stringify(await (await GET()).json())).not.toContain("example.com");
  });

  it("says when a webhook's address came from someone who no longer manages the account", async () => {
    as(admin);
    const theirs = await createHook("https://admin.example.com/x");
    as(other);
    const others = await createHook("https://other.example.com/x");
    as(owner);
    await remove();
    const { GET } = await import("@/app/api/integrations/webhooks/route");
    const { data } = await (await GET()).json();
    const flag = (id: string) => data.endpoints.find((e: { id: string }) => e.id === id).setByFormerManager;
    expect([flag(theirs), flag(others)]).toEqual([true, false]);
    const patched = (await (await patchHook(theirs, { events: ["flow.completed"] })).json()).data.endpoint;
    expect(patched).toMatchObject({ isActive: false, setByFormerManager: true });
    expect(JSON.stringify(data)).not.toContain(admin);
  });

  it("tells managers, not members, what would stop working", async () => {
    as(admin);
    await createKey("admin-here");
    await createHook("https://admin.example.com/x");
    await invite("guest");
    const { GET } = await members();
    as(owner);
    const { data } = await (await GET()).json();
    const row = (userId: string) => data.members.find((m: { user: { id: string } }) => m.user.id === userId);
    expect(row(admin).integrations).toEqual({ apiKeys: 1, webhooks: 1, invitations: 1 });
    expect(row(other).integrations).toEqual({ apiKeys: 0, webhooks: 0, invitations: 0 });
    await prisma.workspaceMember.updateMany({ where: { workspaceId: ws, userId: other }, data: { role: "MEMBER" } });
    as(other);
    expect(JSON.stringify(await (await GET()).json())).not.toContain('"integrations"');
  });
});
