import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { setActiveWorkspaceCookie } from "@/lib/active-workspace";
import { prisma } from "@/lib/db/client";
import { getBaseUrl } from "@/lib/env";
import { completeLogin, LoginStepError, type LoginOutcome } from "@/lib/instagram/complete-login";
import { LOGIN_COOKIE, loginCookieOptions, verifyLoginState } from "@/lib/instagram/login-state";
import { MetaApiError } from "@/lib/meta/client";
import { canManageWorkspace } from "@/lib/workspace-access";

/** Back to Settings, where the result is explained. The login cookie is used up. */
function toSettings(status: string, extra: Record<string, string> = {}) {
  const url = new URL("/settings", getBaseUrl());
  url.search = new URLSearchParams({ instagram: status, ...extra }).toString();
  const response = NextResponse.redirect(url);
  response.cookies.set(LOGIN_COOKIE, "", loginCookieOptions(0));
  return response;
}

function toOutcome(outcome: LoginOutcome) {
  if (outcome.status === "missing_permissions") {
    return toSettings("missing_permissions", { missing: outcome.missing.join(",") });
  }
  if (outcome.status === "choose") return toSettings("choose", { login: outcome.pendingId });
  return toSettings(outcome.status);
}

/** The only diagnostic a self-hoster gets, so it is stored, not just logged. */
async function recordFailure(workspaceId: string, error: unknown): Promise<string> {
  const step = error instanceof LoginStepError ? error.step : "unknown";
  const cause = error instanceof LoginStepError ? error.cause : error;
  const reason = error instanceof Error ? error.message : "Unknown error";
  console.error(`[Instagram callback] Failed at ${step}: ${reason}`);
  await prisma.operationalEvent
    .create({
      data: {
        source: "SYSTEM",
        level: "ERROR",
        workspaceId,
        message: `Instagram connection failed at ${step}: ${reason}`.slice(0, 500),
        payload: {
          step,
          metaCode: cause instanceof MetaApiError ? cause.code : null,
          fbTraceId: cause instanceof MetaApiError ? cause.fbTraceId ?? null : null,
        },
      },
    })
    .catch(() => {});
  // Meta accepted the login but refuses API access for this account: in
  // practice it has no role on an app that has not passed App Review.
  const isRejected = cause instanceof MetaApiError && cause.code === 100 && step !== "code_exchange";
  return isRejected ? "meta_rejected" : "failed";
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const state = verifyLoginState(params.get("state"), request.cookies.get(LOGIN_COOKIE)?.value);
  const code = params.get("code");

  if (params.get("error")) return toSettings("denied");
  if (!state) return toSettings("invalid");
  // Meta documents no error for leaving the Unified Login window early, only
  // that the person comes back. A valid login without a code is that case.
  if (!code) return toSettings("denied");

  const session = await auth();
  if (!session?.user?.id) return NextResponse.redirect(new URL("/login", getBaseUrl()));
  if (session.user.id !== state.userId) return toSettings("invalid");

  const owner = { workspaceId: state.workspaceId, userId: state.userId };
  const membership = await prisma.workspaceMember.findFirst({ where: owner });
  if (!membership || !canManageWorkspace(membership.role)) return toSettings("forbidden");

  let response: NextResponse;
  try {
    response = toOutcome(await completeLogin(owner, code));
  } catch (error) {
    response = toSettings(await recordFailure(owner.workspaceId, error));
  }
  // Land in the account the login was started for (membership checked above),
  // even if another one was picked in a second tab meanwhile.
  setActiveWorkspaceCookie(response, owner.workspaceId);
  return response;
}
