/**
 * Which Meta login this server uses, and everything the Meta app dashboard
 * has to know about it. All addresses come from NEXTAUTH_URL, so what the
 * app sends to Meta and what the setup guide shows can never differ.
 *
 * "unified"    Instagram API with Unified Login (Facebook Login for Business
 *              configuration). Used when META_APP_ID or META_LOGIN_CONFIG_ID
 *              is set. Works without a Facebook Page.
 * "instagram"  Business Login for Instagram, for Meta apps that still have it.
 */

import { getBaseUrl, getMetaGraphApiVersion, requireEnv } from "@/lib/env";

export type LoginMethod = "unified" | "instagram";

export const CALLBACK_PATH = "/api/instagram/callback";
export const WEBHOOK_PATH = "/api/webhook";

/** Without these three the core of the product cannot work. */
export const REQUIRED_PERMISSIONS = [
  "instagram_basic",
  "instagram_manage_comments",
  "instagram_manage_messages",
] as const;

/** Post and follower statistics only; everything else works without it. */
export const INSIGHTS_PERMISSION = "instagram_manage_insights";

/**
 * Not requested by default. When the Meta configuration includes them, the
 * Facebook Page linked to the account is subscribed too
 * (lib/instagram/page-subscription.ts).
 */
export const PAGE_PERMISSIONS = ["pages_show_list", "pages_manage_metadata", "pages_messaging"] as const;

/** Fields to switch on in the app's webhook settings (Instagram). */
export const WEBHOOK_FIELDS = ["comments", "messages", "messaging_postbacks", "messaging_seen"] as const;

const HEX_32_BYTE = /^[a-f0-9]{64}$/i;

export function getLoginMethod(): LoginMethod {
  return process.env.META_APP_ID || process.env.META_LOGIN_CONFIG_ID ? "unified" : "instagram";
}

/** The address exactly as Meta must have it: no trailing slash, no query. */
export function getRedirectUri(): string {
  return new URL(CALLBACK_PATH, getBaseUrl()).toString();
}

export function getWebhookUrl(): string {
  return new URL(WEBHOOK_PATH, getBaseUrl()).toString();
}

export interface MetaAppCredentials {
  appId: string;
  appSecret: string;
}

/** The app behind Unified Login. Its secret is the one on App settings > Basic. */
export function getUnifiedApp(): MetaAppCredentials {
  return { appId: requireEnv("META_APP_ID"), appSecret: requireEnv("FACEBOOK_APP_SECRET") };
}

/** Names of the variables that are missing or malformed for the chosen login. */
export function getMissingLoginEnv(): string[] {
  const names =
    getLoginMethod() === "unified"
      ? ["META_APP_ID", "META_LOGIN_CONFIG_ID", "FACEBOOK_APP_SECRET"]
      : ["INSTAGRAM_APP_ID", "INSTAGRAM_APP_SECRET"];
  return [...names, "ENCRYPTION_KEY", "NEXTAUTH_SECRET"].filter((name) => {
    const value = process.env[name];
    if (!value) return true;
    // A malformed key would only fail after the round trip through Meta.
    return name === "ENCRYPTION_KEY" && !HEX_32_BYTE.test(value);
  });
}

/** Meta's login page. Permissions come from the configuration, not the URL. */
export function getUnifiedAuthorizationUrl(state: string): string {
  const url = new URL(`https://www.facebook.com/${getMetaGraphApiVersion()}/dialog/oauth`);
  url.search = new URLSearchParams({
    client_id: requireEnv("META_APP_ID"),
    config_id: requireEnv("META_LOGIN_CONFIG_ID"),
    redirect_uri: getRedirectUri(),
    response_type: "code",
    // Instagram and Facebook as choices; without it Meta silently continues
    // with whoever is signed in to Facebook in this browser.
    prompt: "login",
    state,
  }).toString();
  return url.toString();
}

/** Instagram Login names its permissions instagram_business_*; compare one set. */
export function normalizePermission(name: string): string {
  return name.trim().replace(/^instagram_business_/, "instagram_");
}

export function missingPermissions(granted: readonly string[], wanted: readonly string[]): string[] {
  const have = new Set(granted.map(normalizePermission));
  return wanted.filter((name) => !have.has(name));
}
