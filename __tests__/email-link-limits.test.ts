import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/client", () => ({ prisma: { user: { findUnique: vi.fn() } } }));
vi.mock("@auth/prisma-adapter", () => ({ PrismaAdapter: () => ({}) }));
vi.mock("next-auth", () => ({
  default: () => ({ handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn(), unstable_update: vi.fn() }),
}));
vi.mock("next-auth/providers/credentials", () => ({ default: (options: unknown) => ({ options }) }));
vi.mock("next-auth/providers/resend", () => ({ default: (options: unknown) => ({ options }) }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "cf-connecting-ip": "203.0.113.9" }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@/lib/workspace", () => ({ ensureWorkspaceForUser: vi.fn(), resolveWorkspaceMembership: vi.fn() }));
const audit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/audit", () => ({ audit }));
const state = vi.hoisted(() => ({ allowed: true, withinLimit: true }));
const registerAttempt = vi.hoisted(() => vi.fn());
vi.mock("@/lib/login-throttle", () => ({
  registerAttempt,
  clearAttempts: vi.fn(),
  clientIp: (headers: Headers) => headers.get("cf-connecting-ip"),
}));
vi.mock("@/lib/signup-policy", () => ({ isEmailAllowedToSignIn: async () => state.allowed }));

const { authConfig } = await import("@/lib/auth");
const signIn = authConfig.callbacks.signIn as unknown as (args: Record<string, unknown>) => Promise<boolean | string>;

const requestLink = (email = "a@example.com") =>
  signIn({
    user: { email },
    account: { provider: "resend", providerAccountId: email },
    email: { verificationRequest: true },
  });
const SENT_PAGE = "/api/auth/verify-request?provider=resend&type=email";

beforeEach(() => {
  audit.mockClear();
  registerAttempt.mockReset().mockImplementation(async () => state.withinLimit);
  state.allowed = true;
  state.withinLimit = true;
});

describe("requesting an email sign-in link", () => {
  it("counts every request in the sign-in callback, whichever endpoint it came through", async () => {
    expect(await requestLink()).toBe(true);
    expect(registerAttempt).toHaveBeenCalledWith("magic-link", { email: "a@example.com", ip: "203.0.113.9" });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "auth.email_link_requested", ip: "203.0.113.9" }));
  });

  it("answers over-limit and unknown addresses like a sent link", async () => {
    state.withinLimit = false;
    expect(await requestLink()).toBe(SENT_PAGE);
    state.withinLimit = true;
    state.allowed = false;
    expect(await requestLink("stranger@example.com")).toBe(SENT_PAGE);
  });

  it("does not count opening the link, and still refuses strangers there", async () => {
    const open = { user: { email: "a@example.com" }, account: { provider: "resend" } };
    expect(await signIn(open)).toBe(true);
    state.allowed = false;
    expect(await signIn(open)).toBe(false);
    expect(registerAttempt).not.toHaveBeenCalled();
  });
});
