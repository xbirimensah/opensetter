import { registerClient, registrationSchema } from "@/lib/oauth/clients";
import { limitByIp, oauthError, oauthJson, readLimitedText } from "@/lib/oauth/http";

export const dynamic = "force-dynamic";

const REQUESTS_PER_MINUTE = 60;

/**
 * POST /api/oauth/register (RFC 7591). Open by design, so it stores
 * nothing: the client_id itself carries the signed registration. Only
 * redirect addresses this server trusts are accepted.
 */
export async function POST(request: Request): Promise<Response> {
  const limited = await limitByIp(request, "register", REQUESTS_PER_MINUTE);
  if (limited) return limited;
  const text = await readLimitedText(request);
  if (text === null) return oauthError(413, "invalid_client_metadata", "Request body too large");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return oauthError(400, "invalid_client_metadata", "Send a JSON body");
  }
  const parsed = registrationSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const isRedirect = issue?.path[0] === "redirect_uris";
    return oauthError(400, isRedirect ? "invalid_redirect_uri" : "invalid_client_metadata", issue?.message ?? "Invalid client metadata");
  }
  const client = registerClient(parsed.data);
  return oauthJson(
    {
      client_id: client.clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: client.name,
      redirect_uris: client.redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    201
  );
}
