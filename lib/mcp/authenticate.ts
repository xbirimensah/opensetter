/**
 * Who may call /mcp: an access token from the sign-in, or a workspace API
 * key. Never the session cookie. Both name exactly one workspace.
 */

import { authenticateApiRequest, API_RATE_LIMIT_PER_MINUTE } from "@/lib/integrations/api-keys";
import { BASE_SCOPES, resourceMetadataUrl } from "@/lib/oauth/config";
import { ACCESS_TOKEN_PREFIX, verifyAccessToken } from "@/lib/oauth/tokens";
import { withinWindowLimit } from "@/lib/utils/window-limit";
import type { McpCaller } from "./caller";

type AuthResult = { ok: true; caller: McpCaller } | { ok: false; response: Response };

/** 401 that tells the client where to sign in (RFC 9728, RFC 6750). */
function unauthorized(error: string | null, message: string): Response {
  const parts = [
    ...(error ? [`error="${error}"`, `error_description="${message}"`] : []),
    `resource_metadata="${resourceMetadataUrl()}"`,
    `scope="${BASE_SCOPES.join(" ")}"`,
  ];
  return Response.json(
    { error: error ?? "unauthorized", error_description: message },
    { status: 401, headers: { "WWW-Authenticate": `Bearer ${parts.join(", ")}`, "Cache-Control": "no-store" } }
  );
}

function bearerToken(request: Request): string | null {
  return /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
}

export async function authenticateMcp(request: Request): Promise<AuthResult> {
  const token = bearerToken(request);
  if (token?.startsWith(ACCESS_TOKEN_PREFIX)) {
    const access = await verifyAccessToken(token);
    if (!access) return { ok: false, response: unauthorized("invalid_token", "The access token is invalid or expired") };
    if (!(await withinWindowLimit(`mcp:${access.connectionId}`, API_RATE_LIMIT_PER_MINUTE, 60))) {
      return {
        ok: false,
        response: Response.json(
          { error: "rate_limited", error_description: "Too many requests, try again in a minute" },
          { status: 429, headers: { "Retry-After": "60" } }
        ),
      };
    }
    return {
      ok: true,
      caller: {
        workspaceId: access.workspaceId,
        scopes: new Set(access.scopes),
        via: "oauth",
        credentialId: access.connectionId,
        userId: access.userId,
      },
    };
  }

  if (!token && !request.headers.has("x-api-key")) {
    return { ok: false, response: unauthorized(null, "Sign in, or send an API key as a Bearer token") };
  }
  const key = await authenticateApiRequest(request);
  if (!key.ok) {
    return {
      ok: false,
      response: key.response.status === 401 ? unauthorized("invalid_token", "Invalid or revoked API key") : key.response,
    };
  }
  return {
    ok: true,
    caller: {
      workspaceId: key.caller.workspaceId,
      // Keys made before this permission existed never get it by themselves.
      scopes: new Set(key.caller.mcpLiveActions ? [...BASE_SCOPES, "live"] : BASE_SCOPES),
      via: "api_key",
      credentialId: key.caller.keyId,
      userId: null,
    },
  };
}
