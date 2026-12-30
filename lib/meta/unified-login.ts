/**
 * Graph API calls for Instagram API with Unified Login. The login hands out a
 * "Business Integration System User" token: it belongs to the client's
 * business portfolio, starts with "EAA" and works on graph.facebook.com.
 */

import { z } from "zod";
import { getRedirectUri, getUnifiedApp } from "@/lib/instagram/login-config";
import { facebookGraphBase, handleResponse, metaFetch } from "@/lib/meta/client";

/** Pages of a list Meta may return before we stop following cursors. */
const MAX_LIST_PAGES = 10;

function bearer(token: string): RequestInit {
  return { headers: { Authorization: `Bearer ${token}` } };
}

const tokenSchema = z.object({ access_token: z.string().min(1), expires_in: z.number().optional() });

function toToken(data: unknown): { accessToken: string; expiresAt: Date | null } {
  const parsed = tokenSchema.safeParse(data);
  if (!parsed.success) throw new Error("Meta answered without an access token");
  const seconds = parsed.data.expires_in;
  return {
    accessToken: parsed.data.access_token,
    expiresAt: seconds && seconds > 0 ? new Date(Date.now() + seconds * 1000) : null,
  };
}

export async function exchangeUnifiedCode(code: string): Promise<{ accessToken: string; expiresAt: Date | null }> {
  const { appId, appSecret } = getUnifiedApp();
  const url = new URL(`${facebookGraphBase()}/oauth/access_token`);
  url.search = new URLSearchParams({
    client_id: appId,
    client_secret: appSecret,
    redirect_uri: getRedirectUri(),
    code,
  }).toString();
  return toToken(await handleResponse(await metaFetch(url)));
}

/** Renews a 60-day system user token without the client. The old one keeps working until it expires. */
export async function refreshSystemUserToken(token: string): Promise<{ accessToken: string; expiresAt: Date | null }> {
  const { appId, appSecret } = getUnifiedApp();
  const url = new URL(`${facebookGraphBase()}/oauth/access_token`);
  url.search = new URLSearchParams({
    grant_type: "fb_exchange_token",
    client_id: appId,
    client_secret: appSecret,
    set_token_expires_in_60_days: "true",
    fb_exchange_token: token,
  }).toString();
  return toToken(await handleResponse(await metaFetch(url)));
}

export interface GrantedInstagramAccount {
  id: string;
  username: string;
}

const accountPageSchema = z.object({
  data: z.array(z.object({ id: z.string().regex(/^\d+$/), username: z.string().default("") })),
  paging: z.object({ next: z.string().optional() }).optional(),
});

/** The Instagram accounts the person shared in the login window. */
export async function listGrantedInstagramAccounts(token: string): Promise<GrantedInstagramAccount[]> {
  const first = new URL(`${facebookGraphBase()}/me/assigned_instagram_accounts`);
  first.searchParams.set("fields", "id,username");
  first.searchParams.set("limit", "100");

  const accounts = new Map<string, GrantedInstagramAccount>();
  let next: string | null = first.toString();
  for (let page = 0; next && page < MAX_LIST_PAGES; page += 1) {
    const body = accountPageSchema.parse(await handleResponse(await metaFetch(next, bearer(token))));
    for (const account of body.data) accounts.set(account.id, account);
    next = body.paging?.next ?? null;
  }
  return [...accounts.values()];
}

export interface TokenInspection {
  isValid: boolean;
  scopes: string[];
  appId: string | null;
  /** Null when the token does not expire. */
  expiresAt: Date | null;
}

const inspectionSchema = z.object({
  data: z.object({
    is_valid: z.boolean().default(false),
    app_id: z.string().optional(),
    scopes: z.array(z.string()).default([]),
    expires_at: z.number().optional(),
  }),
});

async function inspectWith(token: string, inspector: string): Promise<TokenInspection> {
  const url = new URL(`${facebookGraphBase()}/debug_token`);
  url.searchParams.set("input_token", token);
  const { data } = inspectionSchema.parse(await handleResponse(await metaFetch(url, bearer(inspector))));
  return {
    isValid: data.is_valid,
    scopes: data.scopes,
    appId: data.app_id ?? null,
    expiresAt: data.expires_at ? new Date(data.expires_at * 1000) : null,
  };
}

/**
 * Permissions, app and expiry of a token. Our app may inspect its own
 * tokens; a token of another Meta app (accounts connected earlier or by
 * hand) can only inspect itself.
 */
export async function inspectToken(token: string): Promise<TokenInspection> {
  if (process.env.META_APP_ID && process.env.FACEBOOK_APP_SECRET) {
    const { appId, appSecret } = getUnifiedApp();
    try {
      return await inspectWith(token, `${appId}|${appSecret}`);
    } catch {
      // Another app's token: fall through to self-inspection.
    }
  }
  return inspectWith(token, token);
}
