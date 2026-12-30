/**
 * What happens after Meta sends the person back with a code: exchange it,
 * check the permissions, find the account, connect it. The caller has
 * already verified state, session and role.
 */

import { prisma } from "@/lib/db/client";
import { connectInstagramAccount, type ConnectResult, type GrantedAccess } from "@/lib/instagram/connect-account";
import { classifyAccessError } from "@/lib/instagram/connection-check";
import {
  getLoginMethod,
  getRedirectUri,
  missingPermissions,
  REQUIRED_PERMISSIONS,
} from "@/lib/instagram/login-config";
import { savePendingLogin, type LoginOwner } from "@/lib/instagram/pending-login";
import { getLongLivedToken } from "@/lib/meta/client";
import { exchangeCodeForToken } from "@/lib/meta/oauth";
import {
  exchangeUnifiedCode,
  inspectToken,
  listGrantedInstagramAccounts,
  type GrantedInstagramAccount,
} from "@/lib/meta/unified-login";

export type LoginOutcome =
  | { status: "connected" }
  | { status: "choose"; pendingId: string }
  | { status: "missing_permissions"; missing: string[] }
  | { status: "no_account" | "not_professional" | "already_connected" | "one_per_account" };

/** Remembers which call failed, for the event log. */
export class LoginStepError extends Error {
  constructor(
    public step: string,
    public override cause: unknown
  ) {
    super(cause instanceof Error ? cause.message : "Unknown error");
    this.name = "LoginStepError";
  }
}

async function at<T>(step: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new LoginStepError(step, error);
  }
}

async function instagramAccess(code: string): Promise<GrantedAccess> {
  const short = await at("code_exchange", () => exchangeCodeForToken(code, getRedirectUri()));
  const long = await at("long_lived_token", () => getLongLivedToken(short.accessToken));
  return {
    accessToken: long.accessToken,
    expiresAt: new Date(Date.now() + long.expiresIn * 1000),
    metaAppId: process.env.INSTAGRAM_APP_ID ?? null,
    scopes: short.permissions,
    method: "instagram",
  };
}

async function unifiedAccess(code: string): Promise<GrantedAccess> {
  const token = await at("code_exchange", () => exchangeUnifiedCode(code));
  const inspection = await at("token_check", () => inspectToken(token.accessToken));
  return {
    accessToken: token.accessToken,
    expiresAt: inspection.expiresAt ?? token.expiresAt,
    metaAppId: inspection.appId ?? process.env.META_APP_ID ?? null,
    scopes: inspection.scopes,
    method: "unified",
  };
}

/**
 * One shared account: that one. Reconnecting: the account this workspace
 * already has, if it was shared again. Otherwise the person picks.
 */
async function pickAccount(workspaceId: string, accounts: GrantedInstagramAccount[]): Promise<string | null> {
  if (accounts.length === 1) return accounts[0].id;
  const own = await prisma.instagramAccount.findMany({
    where: { workspaceId, instagramId: { in: accounts.map((account) => account.id) } },
    select: { instagramId: true },
  });
  return own.length === 1 ? own[0].instagramId : null;
}

/** Connects, and turns "personal account" into its own outcome. */
export async function connectOrExplain(
  owner: LoginOwner,
  access: GrantedAccess,
  instagramId?: string
): Promise<LoginOutcome> {
  let result: ConnectResult;
  try {
    result = await connectInstagramAccount({
      workspaceId: owner.workspaceId,
      actorUserId: owner.userId,
      access,
      instagramId,
    });
  } catch (error) {
    if (classifyAccessError(error) === "not_professional") return { status: "not_professional" };
    throw new LoginStepError("connect", error);
  }
  return result.ok ? { status: "connected" } : { status: result.reason };
}

export async function completeLogin(owner: LoginOwner, code: string): Promise<LoginOutcome> {
  const unified = getLoginMethod() === "unified";
  const access = unified ? await unifiedAccess(code) : await instagramAccess(code);

  // Nothing is stored in this case: on a reconnect the old, working access
  // must not be replaced by a weaker one. (Older Instagram Login apps do not
  // report permissions; then the connection check has to find out.)
  if (unified || access.scopes.length > 0) {
    const missing = missingPermissions(access.scopes, REQUIRED_PERMISSIONS);
    if (missing.length > 0) return { status: "missing_permissions", missing };
  }
  if (!unified) return connectOrExplain(owner, access);

  const accounts = await at("account_list", () => listGrantedInstagramAccounts(access.accessToken));
  if (accounts.length === 0) return { status: "no_account" };
  const instagramId = await pickAccount(owner.workspaceId, accounts);
  if (instagramId) return connectOrExplain(owner, access, instagramId);
  return { status: "choose", pendingId: await savePendingLogin(owner, access, accounts) };
}
