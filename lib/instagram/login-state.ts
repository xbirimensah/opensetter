/**
 * The `state` value of the Instagram login. It is signed, valid for ten
 * minutes, and tied to three things: the OpenSetter account, the signed-in
 * person, and this browser (a random value that is also in an httpOnly
 * cookie). A link prepared by someone else therefore cannot connect an
 * Instagram account here.
 */

import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { z } from "zod";
import { requireEnv } from "@/lib/env";

export const LOGIN_COOKIE = "opensetter_ig_login";
const COOKIE_PATH = "/api/instagram";
export const STATE_MAX_AGE_MS = 10 * 60 * 1000;
/** Keeps this signature apart from anything else signed with the same secret. */
const SIGNATURE_PURPOSE = "instagram-login-state:";

const payloadSchema = z.object({
  workspaceId: z.string().min(1),
  userId: z.string().min(1),
  nonce: z.string().min(16),
  ts: z.number(),
});
export type LoginState = z.infer<typeof payloadSchema>;

function sign(payload: string): string {
  return createHmac("sha256", requireEnv("NEXTAUTH_SECRET"))
    .update(SIGNATURE_PURPOSE + payload)
    .digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function createLoginState(owner: { workspaceId: string; userId: string }): { state: string; nonce: string } {
  const nonce = randomBytes(24).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ workspaceId: owner.workspaceId, userId: owner.userId, nonce, ts: Date.now() })
  ).toString("base64url");
  return { state: `${payload}.${sign(payload)}`, nonce };
}

export function verifyLoginState(state: string | null, cookieNonce: string | undefined): LoginState | null {
  if (!state || !cookieNonce) return null;
  const [payload, signature, ...rest] = state.split(".");
  if (!payload || !signature || rest.length > 0 || !safeEqual(signature, sign(payload))) return null;
  try {
    const parsed = payloadSchema.safeParse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    if (!parsed.success) return null;
    if (Date.now() - parsed.data.ts > STATE_MAX_AGE_MS) return null;
    return safeEqual(parsed.data.nonce, cookieNonce) ? parsed.data : null;
  } catch {
    return null;
  }
}

export function loginCookieOptions(maxAgeSeconds = STATE_MAX_AGE_MS / 1000) {
  return {
    httpOnly: true,
    // Lax, not Strict: Meta sends the person back with a cross-site redirect.
    sameSite: "lax" as const,
    secure: (process.env.NEXTAUTH_URL ?? "").startsWith("https://"),
    path: COOKIE_PATH,
    maxAge: maxAgeSeconds,
  };
}
