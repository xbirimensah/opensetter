import { limitByIp, oauthError, oauthJson, readForm } from "@/lib/oauth/http";
import { revokeByToken } from "@/lib/oauth/tokens";

export const dynamic = "force-dynamic";

const REQUESTS_PER_MINUTE = 60;

/** POST /api/oauth/revoke (RFC 7009): answers 200 for unknown tokens too. */
export async function POST(request: Request): Promise<Response> {
  const limited = await limitByIp(request, "revoke", REQUESTS_PER_MINUTE);
  if (limited) return limited;
  const form = await readForm(request);
  if (form instanceof Response) return form;
  const token = form.get("token");
  if (!token) return oauthError(400, "invalid_request", "token is missing");
  await revokeByToken(token, form.get("client_id"));
  return oauthJson({});
}
