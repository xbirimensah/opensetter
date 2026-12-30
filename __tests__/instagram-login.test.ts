import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getLoginMethod,
  getMissingLoginEnv,
  getRedirectUri,
  getUnifiedAuthorizationUrl,
  getWebhookUrl,
  missingPermissions,
  REQUIRED_PERMISSIONS,
} from "@/lib/instagram/login-config";
import { createLoginState, loginCookieOptions, STATE_MAX_AGE_MS, verifyLoginState } from "@/lib/instagram/login-state";
import { subscribeLinkedPage } from "@/lib/instagram/page-subscription";
import { subscribeInstagramAccountToWebhooks } from "@/lib/meta/client";
import { exchangeCodeForToken } from "@/lib/meta/oauth";
import { exchangeUnifiedCode, inspectToken, listGrantedInstagramAccounts, refreshSystemUserToken } from "@/lib/meta/unified-login";
import { ALL_SCOPES, FakeMeta, PAGE_SCOPES } from "./helpers/fake-meta";

let meta: FakeMeta;

beforeEach(() => {
  vi.stubEnv("NEXTAUTH_URL", "https://app.example.test/");
  vi.stubEnv("NEXTAUTH_SECRET", "test-secret-with-enough-length");
  vi.stubEnv("ENCRYPTION_KEY", "a1".repeat(32));
  vi.stubEnv("META_APP_ID", "test-app-id");
  vi.stubEnv("META_LOGIN_CONFIG_ID", "test-config-id");
  vi.stubEnv("FACEBOOK_APP_SECRET", "test-app-secret");
  meta = new FakeMeta();
  vi.stubGlobal("fetch", meta.fetch);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("login configuration", () => {
  it("derives every address from NEXTAUTH_URL", () => {
    expect(getRedirectUri()).toBe("https://app.example.test/api/instagram/callback");
    expect(getWebhookUrl()).toBe("https://app.example.test/api/webhook");
  });

  it("sends the person to Meta with the configuration and without a permission list", () => {
    const url = new URL(getUnifiedAuthorizationUrl("the-state"));
    expect(url.origin).toBe("https://www.facebook.com");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "test-app-id",
      config_id: "test-config-id",
      redirect_uri: getRedirectUri(),
      response_type: "code",
      prompt: "login",
      state: "the-state",
    });
  });

  it("keeps Instagram Login for servers that never set the new variables", () => {
    vi.stubEnv("META_APP_ID", "");
    vi.stubEnv("META_LOGIN_CONFIG_ID", "");
    vi.stubEnv("INSTAGRAM_APP_ID", "1");
    vi.stubEnv("INSTAGRAM_APP_SECRET", "2");
    expect(getLoginMethod()).toBe("instagram");
    expect(getMissingLoginEnv()).toEqual([]);
  });

  it("names what is missing, including a malformed encryption key", () => {
    vi.stubEnv("META_LOGIN_CONFIG_ID", "");
    vi.stubEnv("ENCRYPTION_KEY", "short");
    expect(getMissingLoginEnv()).toEqual(["META_LOGIN_CONFIG_ID", "ENCRYPTION_KEY"]);
  });

  it("compares permission names of both logins", () => {
    const instagramLogin = ["instagram_business_basic", "instagram_business_manage_comments"];
    expect(missingPermissions(instagramLogin, REQUIRED_PERMISSIONS)).toEqual(["instagram_manage_messages"]);
  });
});

describe("login state", () => {
  const owner = { workspaceId: "w1", userId: "u1" };

  it("accepts its own state in the same browser", () => {
    const { state, nonce } = createLoginState(owner);
    expect(verifyLoginState(state, nonce)).toMatchObject(owner);
  });

  it("refuses another browser, a missing cookie and a changed payload", () => {
    const { state, nonce } = createLoginState(owner);
    expect(verifyLoginState(state, undefined)).toBeNull();
    expect(verifyLoginState(state, createLoginState(owner).nonce)).toBeNull();
    const [payload, signature] = state.split(".");
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url").toString()), workspaceId: "w2" })
    ).toString("base64url");
    expect(verifyLoginState(`${forged}.${signature}`, nonce)).toBeNull();
    expect(verifyLoginState(`${state}x`, nonce)).toBeNull();
    expect(verifyLoginState(`${state}.x`, nonce)).toBeNull();
    expect(verifyLoginState("", nonce)).toBeNull();
  });

  it("expires", () => {
    vi.useFakeTimers();
    const { state, nonce } = createLoginState(owner);
    vi.advanceTimersByTime(STATE_MAX_AGE_MS + 1);
    expect(verifyLoginState(state, nonce)).toBeNull();
  });

  it("keeps the cookie away from scripts and plain http", () => {
    expect(loginCookieOptions()).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax", path: "/api/instagram" });
  });
});

describe("Unified Login calls", () => {
  it("exchanges the code with the same redirect address the login used", async () => {
    const token = await exchangeUnifiedCode("good");
    expect(token.accessToken).toMatch(/^EAA/);
    expect(meta.calls[0].query).toMatchObject({ code: "good", redirect_uri: getRedirectUri(), client_id: "test-app-id" });
  });

  it("reads tokens without an end date as never expiring", async () => {
    meta.tokenLifetime = null;
    expect((await exchangeUnifiedCode("good")).expiresAt).toBeNull();
    expect((await inspectToken("EAAx")).expiresAt).toBeNull();
  });

  it("renews for 60 days and lists the shared accounts", async () => {
    const renewed = await refreshSystemUserToken("EAAold");
    expect(renewed.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 59 * 24 * 3600 * 1000);
    expect(meta.calls[0].query).toMatchObject({ fb_exchange_token: "EAAold", set_token_expires_in_60_days: "true" });
    expect(await listGrantedInstagramAccounts("EAAx")).toEqual(meta.accounts);
  });

  it("lets a token of another Meta app inspect itself", async () => {
    vi.stubEnv("FACEBOOK_APP_SECRET", "secret-of-another-app");
    expect((await inspectToken("EAAforeign")).scopes).toEqual(ALL_SCOPES);
  });

  it("reads the permissions from both answer shapes of Instagram Login", async () => {
    vi.stubEnv("INSTAGRAM_APP_ID", "1");
    vi.stubEnv("INSTAGRAM_APP_SECRET", "2");
    vi.stubGlobal("fetch", async () => Response.json({ data: [{ access_token: "IG1", user_id: 5, permissions: "a,b" }] }));
    expect(await exchangeCodeForToken("c", "r")).toEqual({ accessToken: "IG1", userId: "5", permissions: ["a", "b"] });
    vi.stubGlobal("fetch", async () => Response.json({ access_token: "IG1", user_id: 5 }));
    expect(await exchangeCodeForToken("c", "r")).toEqual({ accessToken: "IG1", userId: "5", permissions: [] });
  });
});

describe("subscriptions", () => {
  const id = "17840000000000001";

  it("falls back to the essential fields when Meta refuses an extra one", async () => {
    const real = meta.fetch;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) =>
      String(init.body).includes("message_reactions")
        ? Response.json({ error: { code: 100, message: "Param subscribed_fields invalid", type: "x" } }, { status: 400 })
        : real(url, init)
    );
    expect((await subscribeInstagramAccountToWebhooks(id, "EAAx")).success).toBe(true);
    expect(meta.subscriptions.get(id)).toEqual(["comments", "messages", "messaging_postbacks", "messaging_seen"]);
  });

  it("does not look for a Page without the Page permissions", async () => {
    meta.linkedPage = "500";
    expect(await subscribeLinkedPage("EAAx", id, ALL_SCOPES)).toEqual({ status: "not_used", pageId: null });
    expect(meta.calls).toEqual([]);
  });

  it("subscribes the Page linked to this account with the Page's own token", async () => {
    meta.linkedPage = "500";
    expect(await subscribeLinkedPage("EAAx", id, [...ALL_SCOPES, ...PAGE_SCOPES])).toEqual({ status: "subscribed", pageId: "500" });
    expect(meta.called("/500/subscribed_apps", "POST")[0].token).toBe("EAApage");
  });

  it("never throws when the Page cannot be subscribed or does not exist", async () => {
    const scopes = [...ALL_SCOPES, ...PAGE_SCOPES];
    expect((await subscribeLinkedPage("EAAx", id, scopes)).status).toBe("no_page");
    meta.linkedPage = "500";
    meta.canSubscribe = false;
    expect((await subscribeLinkedPage("EAAx", id, scopes)).status).toBe("failed");
  });
});
