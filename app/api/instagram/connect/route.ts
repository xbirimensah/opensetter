import { NextResponse } from "next/server";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";
import { getBaseUrl } from "@/lib/env";
import {
  getLoginMethod,
  getMissingLoginEnv,
  getRedirectUri,
  getUnifiedAuthorizationUrl,
} from "@/lib/instagram/login-config";
import { createLoginState, LOGIN_COOKIE, loginCookieOptions } from "@/lib/instagram/login-state";
import { getAuthorizationUrl } from "@/lib/meta/oauth";

function toApp(path: string) {
  return NextResponse.redirect(new URL(path, getBaseUrl()));
}

/** Starts the login: remembers this browser and sends the person to Meta. */
export async function GET() {
  const context = await getCurrentWorkspaceContext();
  if (!context) return toApp("/login");
  if (!canManageWorkspace(context.role)) return toApp("/settings?instagram=forbidden");

  // Without this check an incomplete .env surfaces as a 500 on a plain <a>
  // navigation, which reads to the user as the button doing nothing at all.
  if (getMissingLoginEnv().length > 0) return toApp("/settings?instagram=misconfigured");

  const { state, nonce } = createLoginState({ workspaceId: context.workspaceId, userId: context.userId });
  // One person often runs several Instagram accounts (one per OpenSetter
  // account), so both logins ask which one instead of silently reusing
  // whoever is signed in.
  const target =
    getLoginMethod() === "unified"
      ? getUnifiedAuthorizationUrl(state)
      : getAuthorizationUrl(getRedirectUri(), state, { forceReauth: true });
  const response = NextResponse.redirect(target);
  response.cookies.set(LOGIN_COOKIE, nonce, loginCookieOptions());
  return response;
}
