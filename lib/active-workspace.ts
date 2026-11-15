/**
 * The account (workspace) a signed-in person is looking at, ManyChat
 * style: one person can belong to many accounts and switches between them.
 *
 * The choice lives in an httpOnly cookie holding a workspace id. The
 * cookie is only a preference: every request checks it against the
 * person's memberships (lib/workspace.ts resolveWorkspaceMembership), so
 * a forged or stale id falls back to their first account and never opens
 * someone else's.
 */

import { cookies } from "next/headers";

export const ACTIVE_WORKSPACE_COOKIE = "opensetter_workspace";

/** Matches cuid ids; anything else in the cookie is ignored. */
const WORKSPACE_ID_PATTERN = /^[a-z0-9]{8,64}$/i;

/** One year: the choice should outlive the 30-day session. */
const COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

export function parseWorkspaceId(value: unknown): string | null {
  return typeof value === "string" && WORKSPACE_ID_PATTERN.test(value) ? value : null;
}

/** The cookie's workspace id, or null outside a request or when unset/garbled. */
export async function readActiveWorkspaceCookie(): Promise<string | null> {
  try {
    const store = await cookies();
    return parseWorkspaceId(store.get(ACTIVE_WORKSPACE_COOKIE)?.value);
  } catch {
    // Called outside a request (scripts, worker): no preference.
    return null;
  }
}

export function activeWorkspaceCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    // Same rule as the Auth.js session cookie: Secure when the app is served over https.
    secure: (process.env.NEXTAUTH_URL ?? "").startsWith("https://"),
    path: "/",
    maxAge: COOKIE_MAX_AGE_SECONDS,
  };
}

/** Put the choice on a response (route handlers). */
export function setActiveWorkspaceCookie(
  response: { cookies: { set: (name: string, value: string, options: ReturnType<typeof activeWorkspaceCookieOptions>) => unknown } },
  workspaceId: string
) {
  response.cookies.set(ACTIVE_WORKSPACE_COOKIE, workspaceId, activeWorkspaceCookieOptions());
}
