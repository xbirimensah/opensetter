/**
 * Active account (workspace) selection: the switcher cookie is only a
 * preference. Membership decides, on every request.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  userId: "user_b" as string | null,
  email: "b@example.com",
  cookie: undefined as string | undefined,
  // workspaceId -> role, for state.userId
  memberships: new Map<string, "OWNER" | "ADMIN" | "MEMBER">(),
}));

const db = vi.hoisted(() => ({
  workspaceMember: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn() },
  workspace: { create: vi.fn(), count: vi.fn(async () => 0), update: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn() },
  user: { findUnique: vi.fn(), findFirst: vi.fn() },
  instagramAccount: { findFirst: vi.fn() },
  workspaceInvitation: { findMany: vi.fn(async () => []) },
  operationalEvent: { create: vi.fn(async () => ({})) },
}));

vi.mock("@/lib/db/client", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({
  getCurrentUserId: async () => state.userId,
  auth: async () => (state.userId ? { user: { id: state.userId, email: state.email } } : null),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "opensetter_workspace" && state.cookie !== undefined ? { name, value: state.cookie } : undefined,
  }),
}));
vi.mock("@/lib/meta/client", () => ({
  getUserInfo: vi.fn(async () => ({ profile_picture_url: "https://cdn.example/pic.jpg" })),
}));
vi.mock("@/lib/meta/oauth", () => ({ decryptToken: (value: string) => value }));

function workspaceRow(id: string) {
  return { id, name: `name-${id}`, ownerId: "owner", createdAt: new Date(), updatedAt: new Date() };
}

function wireMemberships() {
  db.workspaceMember.findUnique.mockImplementation(async ({ where }: { where: { workspaceId_userId: { workspaceId: string; userId: string } } }) => {
    const { workspaceId, userId } = where.workspaceId_userId;
    const role = userId === state.userId ? state.memberships.get(workspaceId) : undefined;
    return role ? { id: `m-${workspaceId}`, workspaceId, userId, role, workspace: workspaceRow(workspaceId) } : null;
  });
  db.workspaceMember.findFirst.mockImplementation(async ({ where }: { where: { userId: string } }) => {
    if (where.userId !== state.userId) return null;
    const first = [...state.memberships.entries()][0];
    return first ? { workspaceId: first[0], userId: where.userId, role: first[1], workspace: workspaceRow(first[0]) } : null;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  state.userId = "user_b";
  state.email = "b@example.com";
  state.cookie = undefined;
  state.memberships = new Map([
    ["wsbbbbbbbb", "OWNER"],
    ["wscccccccc", "MEMBER"],
  ]);
  wireMemberships();
});

describe("getCurrentWorkspaceContext", () => {
  it("uses the first membership when no account was picked", async () => {
    const { getCurrentWorkspaceContext } = await import("@/lib/workspace-access");
    const context = await getCurrentWorkspaceContext();
    expect(context).toMatchObject({ workspaceId: "wsbbbbbbbb", role: "OWNER" });
  });

  it("uses the picked account when the user is a member of it, with that membership's role", async () => {
    state.cookie = "wscccccccc";
    const { getCurrentWorkspaceContext } = await import("@/lib/workspace-access");
    const context = await getCurrentWorkspaceContext();
    expect(context).toMatchObject({ workspaceId: "wscccccccc", role: "MEMBER" });
  });

  it("ignores a cookie naming someone else's account and falls back to the user's own", async () => {
    state.cookie = "wsaaaaaaaa"; // workspace A: user B is not a member
    const { getCurrentWorkspaceContext } = await import("@/lib/workspace-access");
    const context = await getCurrentWorkspaceContext();
    expect(context?.workspaceId).toBe("wsbbbbbbbb");
    expect(context?.workspaceId).not.toBe("wsaaaaaaaa");
  });

  it("ignores a garbled cookie", async () => {
    state.cookie = "../../etc'; drop";
    const { getCurrentWorkspaceContext } = await import("@/lib/workspace-access");
    expect((await getCurrentWorkspaceContext())?.workspaceId).toBe("wsbbbbbbbb");
    expect(db.workspaceMember.findUnique).not.toHaveBeenCalled();
  });

  it("returns null when signed out, whatever the cookie says", async () => {
    state.userId = null;
    state.cookie = "wsbbbbbbbb";
    const { getCurrentWorkspaceContext } = await import("@/lib/workspace-access");
    expect(await getCurrentWorkspaceContext()).toBeNull();
  });
});

describe("POST /api/workspaces/active (switch)", () => {
  function req(body: unknown) {
    return new Request("https://app.test/api/workspaces/active", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }) as unknown as import("next/server").NextRequest;
  }

  it("switches to an account the user belongs to and sets an httpOnly cookie", async () => {
    const { POST } = await import("@/app/api/workspaces/active/route");
    const res = await POST(req({ workspaceId: "wscccccccc" }));
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("opensetter_workspace=wscccccccc");
    expect(cookie.toLowerCase()).toContain("httponly");
    expect(cookie.toLowerCase()).toContain("samesite=lax");
  });

  it("refuses an account the user does not belong to and sets no cookie", async () => {
    const { POST } = await import("@/app/api/workspaces/active/route");
    const res = await POST(req({ workspaceId: "wsaaaaaaaa" }));
    expect(res.status).toBe(404);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("refuses when signed out", async () => {
    state.userId = null;
    const { POST } = await import("@/app/api/workspaces/active/route");
    expect((await POST(req({ workspaceId: "wsbbbbbbbb" }))).status).toBe(401);
  });

  it("rejects ids that are not workspace ids", async () => {
    const { POST } = await import("@/app/api/workspaces/active/route");
    expect((await POST(req({ workspaceId: { $ne: null } }))).status).toBe(400);
    expect(db.workspaceMember.findUnique).not.toHaveBeenCalled();
  });
});

describe("GET /api/workspaces (switcher list)", () => {
  it("lists only the user's own memberships", async () => {
    db.workspaceMember.findMany.mockResolvedValue([
      { role: "OWNER", workspace: { id: "wsbbbbbbbb", name: "@b", instagramAccounts: [{ username: "b" }] } },
    ]);
    const { GET } = await import("@/app/api/workspaces/route");
    const body = await (await GET()).json();
    expect(db.workspaceMember.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "user_b" } })
    );
    expect(body.data.workspaces).toEqual([
      { id: "wsbbbbbbbb", name: "@b", role: "OWNER", instagramUsername: "b" },
    ]);
  });
});

describe("POST /api/workspaces (add account)", () => {
  it("lets an operator add an account, as OWNER, and makes it active", async () => {
    vi.stubEnv("OPENSETTER_OPERATOR_EMAILS", "b@example.com");
    db.user.findUnique.mockResolvedValue({ email: "b@example.com" });
    db.workspace.create.mockResolvedValue({ id: "wsnewnewnew", name: "New account" });
    const { POST } = await import("@/app/api/workspaces/route");
    const res = await POST();
    expect(res.status).toBe(200);
    expect(db.workspace.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          ownerId: "user_b",
          members: { create: { userId: "user_b", role: "OWNER" } },
        }),
      })
    );
    expect(res.headers.get("set-cookie")).toContain("opensetter_workspace=wsnewnewnew");
    vi.unstubAllEnvs();
  });

  it("refuses people who don't run the instance", async () => {
    vi.stubEnv("OPENSETTER_OPERATOR_EMAILS", "operator@example.com");
    db.user.findUnique.mockResolvedValue({ email: "b@example.com" });
    const { POST } = await import("@/app/api/workspaces/route");
    expect((await POST()).status).toBe(403);
    expect(db.workspace.create).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});

describe("PATCH /api/workspaces (rename)", () => {
  function req(body: unknown) {
    return new Request("https://app.test/api/workspaces", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }) as unknown as import("next/server").NextRequest;
  }

  it("renames only the active account, and only for owners and admins", async () => {
    state.cookie = "wscccccccc"; // MEMBER here
    const { PATCH } = await import("@/app/api/workspaces/route");
    expect((await PATCH(req({ name: "x" }))).status).toBe(403);

    state.cookie = "wsbbbbbbbb"; // OWNER here
    db.workspace.update.mockResolvedValue({ id: "wsbbbbbbbb", name: "Renamed" });
    expect((await PATCH(req({ name: "Renamed" }))).status).toBe(200);
    expect(db.workspace.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "wsbbbbbbbb" } })
    );
  });
});

describe("GET /api/workspaces/[id]/avatar", () => {
  const call = async (id: string) => {
    const { GET } = await import("@/app/api/workspaces/[id]/avatar/route");
    return GET(new Request("https://app.test") as never, { params: Promise.resolve({ id }) });
  };

  it("redirects members to the account's Instagram picture", async () => {
    db.instagramAccount.findFirst.mockResolvedValue({ id: "ig1", accessToken: "t" });
    const res = await call("wsbbbbbbbb");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://cdn.example/pic.jpg");
  });

  it("answers 404 for an account the user is not a member of, without touching its Instagram", async () => {
    const res = await call("wsaaaaaaaa");
    expect(res.status).toBe(404);
    expect(db.instagramAccount.findFirst).not.toHaveBeenCalled();
  });
});
