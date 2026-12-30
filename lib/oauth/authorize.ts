/** Checks an authorization request, and builds the address the browser returns to. */

import { redirectMatches, resolveClient, type OAuthClient } from "./clients";
import { issuerUrl, mcpUrl } from "./config";

const STATE_MAX = 4_000;
/** BASE64URL(SHA256(verifier)) is always 43 characters. */
const CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface AuthorizeRequest {
  client: OAuthClient;
  redirectUri: string;
  state: string | null;
  codeChallenge: string;
}

export type AuthorizeResult =
  | { ok: true; request: AuthorizeRequest }
  /** Nobody to return to safely: show the message, never redirect. */
  | { ok: false; message: string }
  /** The app is known, so it gets the error back. */
  | { ok: false; redirectTo: string };

export function returnUrl(redirectUri: string, state: string | null, result: Record<string, string>): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(result)) url.searchParams.set(key, value);
  if (state !== null) url.searchParams.set("state", state);
  // RFC 9207: lets the app notice an answer from the wrong server.
  url.searchParams.set("iss", issuerUrl());
  return url.toString();
}

export function sameResource(value: string): boolean {
  return value.replace(/\/+$/, "") === mcpUrl();
}

export async function parseAuthorizeRequest(params: URLSearchParams): Promise<AuthorizeResult> {
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length) {
    return { ok: false, message: "This sign-in link is malformed. Start again in the app you want to connect." };
  }
  const client = await resolveClient(params.get("client_id") ?? "");
  if (!client) {
    return { ok: false, message: "OpenSetter does not know the app that sent you here. Start again in the app you want to connect." };
  }
  const redirectUri = params.get("redirect_uri") ?? "";
  if (!redirectMatches(client, redirectUri)) {
    return { ok: false, message: "The app asked to return to an address it did not register. Nothing was connected." };
  }

  const state = params.get("state");
  const fail = (error: string, description: string): AuthorizeResult => ({
    ok: false,
    redirectTo: returnUrl(redirectUri, state && state.length <= STATE_MAX ? state : null, {
      error,
      error_description: description,
    }),
  });
  if (state && state.length > STATE_MAX) return fail("invalid_request", "state is too long");
  if (params.get("response_type") !== "code") return fail("unsupported_response_type", "Only response_type=code is supported");
  const codeChallenge = params.get("code_challenge") ?? "";
  if (params.get("code_challenge_method") !== "S256" || !CHALLENGE_PATTERN.test(codeChallenge)) {
    return fail("invalid_request", "PKCE with code_challenge_method=S256 is required");
  }
  const resource = params.get("resource");
  if (resource !== null && !sameResource(resource)) return fail("invalid_target", "This server only issues tokens for its MCP endpoint");

  return { ok: true, request: { client, redirectUri, state, codeChallenge } };
}
