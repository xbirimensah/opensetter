/** Request helpers of the public OAuth endpoints (token, register, revoke). */

import { clientIp } from "@/lib/client-ip";
import { withinWindowLimit } from "@/lib/utils/window-limit";

const MAX_BODY_BYTES = 32 * 1024;
const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache" };

export function oauthJson(body: object, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

export function oauthError(status: number, error: string, description: string): Response {
  return oauthJson({ error, error_description: description }, status);
}

/** Reads at most MAX_BODY_BYTES, whatever Content-Length claims; null when longer. */
export async function readLimitedText(request: Request, maxBytes: number = MAX_BODY_BYTES): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** A urlencoded form, or the error response to send. Repeated fields are refused. */
export async function readForm(request: Request): Promise<URLSearchParams | Response> {
  const type = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!type.startsWith("application/x-www-form-urlencoded")) {
    return oauthError(400, "invalid_request", "Send application/x-www-form-urlencoded");
  }
  const text = await readLimitedText(request);
  if (text === null) return oauthError(413, "invalid_request", "Request body too large");
  const form = new URLSearchParams(text);
  const keys = [...form.keys()];
  if (new Set(keys).size !== keys.length) return oauthError(400, "invalid_request", "A parameter was sent twice");
  return form;
}

/** Null when the caller may go on, else the 429 to send. */
export async function limitByIp(request: Request, name: string, perMinute: number): Promise<Response | null> {
  const ip = clientIp(request.headers) ?? "unknown";
  if (await withinWindowLimit(`oauth-${name}:${ip}`, perMinute, 60)) return null;
  const response = oauthError(429, "temporarily_unavailable", "Too many requests, try again in a minute");
  response.headers.set("Retry-After", "60");
  return response;
}
