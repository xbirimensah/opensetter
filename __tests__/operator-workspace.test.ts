/**
 * Server resources (CLI login, env API key, knowledge base) belong to the
 * operator's own account only, never to another account they own.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  workspace: { findUnique: vi.fn(), findFirst: vi.fn() },
  user: { findFirst: vi.fn() },
}));
vi.mock("@/lib/db/client", () => ({ prisma: db }));

const OPERATOR = { id: "op", email: "op@example.com" };

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("OPENSETTER_OPERATOR_EMAILS", "op@example.com");
  db.workspace.findUnique.mockResolvedValue({ owner: OPERATOR });
  db.workspace.findFirst.mockResolvedValue({ id: "ws_first" });
});

describe("isOperatorWorkspace", () => {
  it("is true for the operator's first owned workspace", async () => {
    const { isOperatorWorkspace } = await import("@/lib/ai-setter/operator");
    expect(await isOperatorWorkspace("ws_first")).toBe(true);
  });

  it("is false for a later account the operator added for another Instagram", async () => {
    const { isOperatorWorkspace } = await import("@/lib/ai-setter/operator");
    expect(await isOperatorWorkspace("ws_zara")).toBe(false);
    expect(db.workspace.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ownerId: "op" } })
    );
  });

  it("follows OPENSETTER_OPERATOR_WORKSPACE_IDS when set", async () => {
    vi.stubEnv("OPENSETTER_OPERATOR_WORKSPACE_IDS", "ws_first, ws_second");
    const { isOperatorWorkspace } = await import("@/lib/ai-setter/operator");
    expect(await isOperatorWorkspace("ws_second")).toBe(true);
    expect(await isOperatorWorkspace("ws_zara")).toBe(false);
  });

  it("is false for workspaces owned by anyone else, listed id or not", async () => {
    vi.stubEnv("OPENSETTER_OPERATOR_WORKSPACE_IDS", "ws_other");
    db.workspace.findUnique.mockResolvedValue({ owner: { id: "x", email: "x@example.com" } });
    const { isOperatorWorkspace } = await import("@/lib/ai-setter/operator");
    expect(await isOperatorWorkspace("ws_other")).toBe(false);
  });
});

describe("isOperatorEmail", () => {
  it("matches the configured operator emails only", async () => {
    const { isOperatorEmail } = await import("@/lib/ai-setter/operator");
    expect(isOperatorEmail(" OP@example.com ")).toBe(true);
    expect(isOperatorEmail("zara@example.com")).toBe(false);
    expect(isOperatorEmail(null)).toBe(false);
  });

  it("is nobody in production without the env, anyone in local dev", async () => {
    vi.stubEnv("OPENSETTER_OPERATOR_EMAILS", "");
    vi.stubEnv("NODE_ENV", "production");
    const { isOperatorEmail } = await import("@/lib/ai-setter/operator");
    expect(isOperatorEmail("a@example.com")).toBe(false);
    vi.stubEnv("NODE_ENV", "development");
    expect(isOperatorEmail("a@example.com")).toBe(true);
  });
});
