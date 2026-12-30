/** Server-level details stay with the operator's workspace. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({ operator: false, role: "OWNER" }));
const discoverCliProviders = vi.hoisted(() => vi.fn(async () => [{ provider: "claude-cli", version: "9.9.9-cli" }]));
vi.mock("@/lib/workspace-access", () => ({
  getCurrentWorkspaceContext: async () => ({ workspaceId: "ws1", userId: "u1", role: state.role }),
  canManageWorkspace: (role: string) => role !== "MEMBER",
}));
vi.mock("@/lib/ai-setter/operator", () => ({ isOperatorWorkspace: async () => state.operator }));
vi.mock("@/lib/db/client", () => ({
  prisma: {
    webhookEvent: { findMany: async () => [] },
    dmLog: { findMany: async () => [] },
    operationalEvent: { findMany: async () => [] },
    instagramAccount: { findMany: async () => [{ instagramId: "ig_own" }] },
  },
}));
vi.mock("@/lib/queue/client", () => ({ getDMQueue: () => ({ getJobCounts: async () => ({ waiting: 7, failed: 3 }) }) }));
vi.mock("@/lib/ops/worker-health", () => ({
  getWorkerHealth: async () => ({
    healthy: true,
    ageMs: 5,
    heartbeat: { status: "running", worker: "dm", pid: 4242, hostname: "server-name", checkedAt: "2026-12-30T00:00:00Z" },
  }),
  getWorkerAlerts: async () => [
    { level: "error", message: "other failed", instagramAccountId: "ig_other", createdAt: "x" },
    { level: "error", message: "unassigned failed", createdAt: "x" },
    { level: "error", message: "own failed", instagramAccountId: "ig_own", createdAt: "x" },
  ],
}));
vi.mock("@/lib/ai-setter/providers/cli", async (original) => ({
  ...(await original<typeof import("@/lib/ai-setter/providers/cli")>()),
  discoverCliProviders,
}));
vi.mock("@/lib/ai-setter/providers/credentials", () => ({
  listProviderStatuses: async () => [],
  saveProviderCredential: vi.fn(),
  deleteProviderCredential: vi.fn(),
}));

const diagnostics = await import("@/app/api/admin/diagnostics/route");
const providers = await import("@/app/api/ai-setter/providers/route");
const getProviders = (query = "") =>
  providers.GET(new NextRequest(`http://localhost/api/ai-setter/providers${query}`)).then((res) => res.json());

beforeEach(() => {
  state.operator = false;
  state.role = "OWNER";
  discoverCliProviders.mockClear();
});

describe("diagnostics", () => {
  it("shows a customer only their own alerts and no server details", async () => {
    const { data } = await (await diagnostics.GET()).json();
    expect(data.workerAlerts.map((a: { message: string }) => a.message)).toEqual(["own failed"]);
    expect(data.queueCounts).toEqual({});
    expect(data.workerHealth).toEqual({ healthy: true, ageMs: 5, heartbeat: null });
  });

  it("shows the operator everything", async () => {
    state.operator = true;
    const { data } = await (await diagnostics.GET()).json();
    expect(data.workerAlerts).toHaveLength(3);
    expect(data.queueCounts.waiting).toBe(7);
    expect(data.workerHealth.heartbeat.pid).toBe(4242);
  });
});

describe("model providers", () => {
  it("hides the server's CLI logins and fallback from other workspaces", async () => {
    const { data } = await getProviders("?refresh=1");
    expect(data.cli).toEqual([]);
    expect(data.envFallback).toEqual({ provider: "none", model: "", hasKey: false, kind: "api" });
    expect(discoverCliProviders).not.toHaveBeenCalled();
  });

  it("lets only managers of the operator workspace re-run discovery", async () => {
    state.operator = true;
    expect((await getProviders("?refresh=1")).data.cli).toHaveLength(1);
    expect(discoverCliProviders).toHaveBeenLastCalledWith({ refresh: true });
    state.role = "MEMBER";
    await getProviders("?refresh=1");
    expect(discoverCliProviders).toHaveBeenLastCalledWith({ refresh: false });
  });
});
