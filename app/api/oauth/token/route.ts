import { audit } from "@/lib/audit";
import { prisma } from "@/lib/db/client";
import { sameResource } from "@/lib/oauth/authorize";
import { limitByIp, oauthError, oauthJson, readForm } from "@/lib/oauth/http";
import { exchangeCode, OAuthRequestError, refreshTokens } from "@/lib/oauth/tokens";

export const dynamic = "force-dynamic";

/** Hosted Claude calls from a few shared addresses, so this is generous. */
const REQUESTS_PER_MINUTE = 300;

function required(form: URLSearchParams, name: string): string {
  const value = form.get(name);
  if (!value) throw new OAuthRequestError("invalid_request", `${name} is missing`);
  return value;
}

async function grant(form: URLSearchParams): Promise<Response> {
  const grantType = required(form, "grant_type");
  const clientId = required(form, "client_id");
  const resource = form.get("resource");
  if (resource !== null && !sameResource(resource)) {
    throw new OAuthRequestError("invalid_target", "This server only issues tokens for its MCP endpoint");
  }
  if (grantType === "authorization_code") {
    const { connectionId, ...tokens } = await exchangeCode({
      code: required(form, "code"),
      clientId,
      redirectUri: form.get("redirect_uri"),
      codeVerifier: required(form, "code_verifier"),
    });
    const connection = await prisma.mcpConnection.findUnique({ where: { id: connectionId } });
    await audit({
      action: "mcp.connected",
      workspaceId: connection?.workspaceId,
      actorUserId: connection?.userId,
      detail: { connectionId, client: connection?.clientName ?? null, scopes: tokens.scope },
    });
    return oauthJson(tokens);
  }
  if (grantType === "refresh_token") {
    return oauthJson(await refreshTokens({ refreshToken: required(form, "refresh_token"), clientId }));
  }
  throw new OAuthRequestError("unsupported_grant_type", "Use authorization_code or refresh_token");
}

/** POST /api/oauth/token : swaps a code or a refresh token for new tokens. */
export async function POST(request: Request): Promise<Response> {
  const limited = await limitByIp(request, "token", REQUESTS_PER_MINUTE);
  if (limited) return limited;
  const form = await readForm(request);
  if (form instanceof Response) return form;
  try {
    return await grant(form);
  } catch (error) {
    if (error instanceof OAuthRequestError) return oauthError(400, error.code, error.message);
    console.error("[oauth] token request failed:", error);
    return oauthError(500, "server_error", "Could not issue tokens");
  }
}
