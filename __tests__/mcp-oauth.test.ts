/** The parts of the MCP sign-in that need no database: apps, redirects, requests. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const guarded = vi.hoisted(() => ({ requestGuarded: vi.fn() }));
vi.mock("@/lib/ai-setter/providers/guarded-request", () => guarded);

import { parseAuthorizeRequest, returnUrl, sameResource } from "@/lib/oauth/authorize";
import { redirectMatches, registerClient, registrationSchema, resolveClient } from "@/lib/oauth/clients";
import { isAllowedRedirect } from "@/lib/oauth/config";
import { authorizationServerMetadata, protectedResourceMetadata } from "@/lib/oauth/metadata";

const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const CHALLENGE = "a".repeat(43);

beforeEach(() => {
  vi.stubEnv("NEXTAUTH_URL", "https://app.test");
  vi.stubEnv("NEXTAUTH_SECRET", "unit-test-secret-value");
  guarded.requestGuarded.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

const register = (redirect_uris: string[], client_name = "Claude") =>
  registerClient(registrationSchema.parse({ redirect_uris, client_name }));

describe("redirect addresses", () => {
  it.each([CALLBACK, "http://localhost:4321/callback", "http://127.0.0.1/callback"])("allows %s", (url) => {
    expect(isAllowedRedirect(url)).toBe(true);
  });

  it.each([
    "https://evil.example/callback",
    "https://claude.ai/other",
    "https://claude.ai/api/mcp/auth_callback?x=1",
    "https://claude.ai.evil.example/api/mcp/auth_callback",
    "https://user@claude.ai/api/mcp/auth_callback",
    "http://claude.ai/api/mcp/auth_callback",
    "https://localhost/callback",
    "http://localhost.evil.example/callback",
    "http://localhost/callback#x",
    "javascript:alert(1)",
    "myapp://callback",
    "",
  ])("refuses %s", (url) => {
    expect(isAllowedRedirect(url)).toBe(false);
  });

  it("allows hosts the operator adds", () => {
    vi.stubEnv("MCP_OAUTH_CLIENT_HOSTS", "other.example, second.example");
    expect(isAllowedRedirect("https://second.example/cb")).toBe(true);
    expect(isAllowedRedirect("https://third.example/cb")).toBe(false);
  });
});

describe("registered clients", () => {
  it("round-trips through its signed id", async () => {
    const client = register([CALLBACK]);
    expect(await resolveClient(client.clientId)).toEqual(client);
  });

  it("refuses a changed or foreign id", async () => {
    const { clientId } = register([CALLBACK]);
    const forged = Buffer.from(JSON.stringify({ n: "Claude", r: ["http://localhost/x"] })).toString("base64url");
    expect(await resolveClient(`dcr_${forged}.${clientId.split(".")[1]}`)).toBeNull();
    vi.stubEnv("NEXTAUTH_SECRET", "another-secret-value-here");
    expect(await resolveClient(clientId)).toBeNull();
  });

  it("refuses a registration with an address it does not trust", () => {
    expect(registrationSchema.safeParse({ redirect_uris: [CALLBACK, "https://evil.example/cb"] }).success).toBe(false);
    expect(registrationSchema.safeParse({ redirect_uris: [] }).success).toBe(false);
  });

  it("cleans the name shown on the consent page", () => {
    expect(register([CALLBACK], "Cla\u202eude\n\u0000").name).toBe("Claude");
  });

  it("lets a local app use any port, but not another path or host", () => {
    const client = register(["http://localhost/callback"]);
    expect(redirectMatches(client, "http://localhost:51234/callback")).toBe(true);
    expect(redirectMatches(client, "http://localhost:51234/other")).toBe(false);
    expect(redirectMatches(client, "http://127.0.0.1:51234/callback")).toBe(false);
    expect(redirectMatches(client, CALLBACK)).toBe(false);
  });
});

describe("client metadata documents", () => {
  const document = (overrides: object = {}) => ({
    status: 200,
    body: JSON.stringify({ client_id: "https://claude.ai/oauth/doc", client_name: "Claude", redirect_uris: [CALLBACK], ...overrides }),
  });

  it("only fetches from trusted hosts", async () => {
    for (const id of ["https://evil.example/doc", "http://claude.ai/doc", "https://claude.ai:8443/doc", "https://127.0.0.1/doc", "https://claude.ai/doc?x=1", "nonsense"]) {
      expect(await resolveClient(id)).toBeNull();
    }
    expect(guarded.requestGuarded).not.toHaveBeenCalled();
  });

  it("requires the document to name its own address", async () => {
    guarded.requestGuarded.mockResolvedValueOnce(document({ client_id: "https://claude.ai/oauth/else" }));
    expect(await resolveClient("https://claude.ai/oauth/doc")).toBeNull();
    guarded.requestGuarded.mockRejectedValueOnce(new Error("down"));
    expect(await resolveClient("https://claude.ai/oauth/doc")).toBeNull();
    guarded.requestGuarded.mockResolvedValueOnce(document());
    expect(await resolveClient("https://claude.ai/oauth/doc")).toMatchObject({ name: "Claude", redirectUris: [CALLBACK] });
    // Cached: the queue of mocks is empty now.
    expect(await resolveClient("https://claude.ai/oauth/doc")).not.toBeNull();
  });
});

describe("authorization request", () => {
  const params = (overrides: Record<string, string | null> = {}) => {
    const base: Record<string, string | null> = {
      response_type: "code",
      client_id: register([CALLBACK]).clientId,
      redirect_uri: CALLBACK,
      state: "s 1&x",
      code_challenge: CHALLENGE,
      code_challenge_method: "S256",
      resource: "https://app.test/mcp",
      ...overrides,
    };
    return new URLSearchParams(Object.entries(base).flatMap(([k, v]) => (v === null ? [] : [[k, v]])));
  };

  it("accepts a complete request", async () => {
    expect(await parseAuthorizeRequest(params())).toMatchObject({ ok: true, request: { redirectUri: CALLBACK, state: "s 1&x" } });
  });

  it("never redirects for an unknown app or address", async () => {
    const cases: Array<Record<string, string | null>> = [{ client_id: "dcr_x.y" }, { client_id: null }, { redirect_uri: "https://evil.example/" }, { redirect_uri: null }];
    for (const bad of cases) {
      const result = await parseAuthorizeRequest(params(bad));
      expect(result.ok).toBe(false);
      expect(result).not.toHaveProperty("redirectTo");
    }
    const twice = params();
    twice.append("redirect_uri", "https://evil.example/");
    expect(await parseAuthorizeRequest(twice)).not.toHaveProperty("redirectTo");
  });

  it.each([
    [{ response_type: "token" }, "unsupported_response_type"],
    [{ code_challenge: null }, "invalid_request"],
    [{ code_challenge_method: "plain" }, "invalid_request"],
    [{ resource: "https://other.example/mcp" }, "invalid_target"],
  ])("sends %o back to the app as %s", async (bad, error) => {
    const result = await parseAuthorizeRequest(params(bad as Record<string, string | null>));
    const url = new URL((result as { redirectTo: string }).redirectTo);
    expect(`${url.origin}${url.pathname}`).toBe(CALLBACK);
    expect(url.searchParams.get("error")).toBe(error);
    expect(url.searchParams.get("state")).toBe("s 1&x");
    expect(url.searchParams.get("iss")).toBe("https://app.test");
  });

  it("encodes state and code into the return address", () => {
    const url = new URL(returnUrl("http://localhost:1/callback", "a&code=evil", { code: "real" }));
    expect(url.searchParams.getAll("code")).toEqual(["real"]);
    expect(url.searchParams.get("state")).toBe("a&code=evil");
  });
});

describe("metadata", () => {
  it("has what Claude needs to sign in", () => {
    const server = authorizationServerMetadata();
    expect(server.issuer).toBe("https://app.test");
    expect(server.client_id_metadata_document_supported).toBe(true);
    expect(server.token_endpoint_auth_methods_supported).toContain("none");
    expect(server.code_challenge_methods_supported).toEqual(["S256"]);
    expect(server.scopes_supported).toContain("offline_access");
    const resource = protectedResourceMetadata();
    expect(resource.resource).toBe("https://app.test/mcp");
    expect(resource.authorization_servers).toEqual([server.issuer]);
    expect(resource.scopes_supported).not.toContain("live");
    expect(sameResource("https://app.test/mcp/")).toBe(true);
  });
});
