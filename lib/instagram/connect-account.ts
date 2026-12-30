/**
 * The last step of every way to connect an account (login, account picker,
 * script): set up the notifications at Meta, then store the encrypted token.
 * Reconnecting updates the same row, so flows, chats and statistics stay.
 */

import { Prisma } from "@/app/generated/prisma/client";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/db/client";
import { canConnectInstagramAccount } from "@/lib/instagram-accounts";
import type { ConnectionProbe } from "@/lib/instagram/connection-report";
import type { LoginMethod } from "@/lib/instagram/login-config";
import { subscribeLinkedPage } from "@/lib/instagram/page-subscription";
import { getAccountIdentity, isUnifiedLoginToken, subscribeInstagramAccountToWebhooks } from "@/lib/meta/client";
import { encryptToken } from "@/lib/meta/oauth";

export interface GrantedAccess {
  accessToken: string;
  expiresAt: Date | null;
  metaAppId: string | null;
  scopes: string[];
  method: LoginMethod;
}

export type ConnectResult =
  | { ok: true; accountId: string; username: string }
  | { ok: false; reason: "already_connected" | "one_per_account" };

async function subscribeAccount(instagramId: string, token: string): Promise<boolean> {
  try {
    return Boolean((await subscribeInstagramAccountToWebhooks(instagramId, token)).success);
  } catch (error) {
    // Not fatal: the connection check shows it with a button to try again.
    console.warn("[Instagram connect] Webhook subscription failed:", error instanceof Error ? error.message : error);
    return false;
  }
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function connectInstagramAccount(input: {
  workspaceId: string;
  actorUserId: string | null;
  access: GrantedAccess;
  /** Required with Unified Login, where the token does not name an account. */
  instagramId?: string;
}): Promise<ConnectResult> {
  const { workspaceId, access } = input;
  const identity = await getAccountIdentity(access.accessToken, input.instagramId);
  // Webhooks and the messaging API use the professional account ID
  // (`user_id` with Instagram Login), not the app-scoped `id`.
  const instagramId = input.instagramId ?? identity.user_id ?? identity.id;

  const allowed = await canConnectInstagramAccount({ workspaceId, instagramId });
  if (!allowed.allowed) return { ok: false, reason: allowed.reason };

  const isFirstConnect = (await prisma.instagramAccount.count({ where: { workspaceId } })) === 0;
  const webhookSubscribed = await subscribeAccount(instagramId, access.accessToken);
  const page = isUnifiedLoginToken(access.accessToken)
    ? await subscribeLinkedPage(access.accessToken, instagramId, access.scopes)
    : { status: "not_used" as const, pageId: null };

  const data = {
    username: identity.username,
    name: identity.name ?? null,
    accessToken: encryptToken(access.accessToken),
    tokenExpiresAt: access.expiresAt,
    webhookSubscribed,
    loginMethod: access.method,
    metaAppId: access.metaAppId,
    grantedScopes: access.scopes,
    facebookPageId: page.pageId,
    disconnectedAt: null,
    tokenRefreshFailedAt: null,
    // A new login has to prove itself: events of the old one do not count.
    lastCommentEventAt: null,
    lastMessageEventAt: null,
    connectionCheck: { access: "unknown", messageAccess: "unknown", subscription: "unknown", page: page.status } satisfies ConnectionProbe,
    connectionCheckedAt: null,
  };

  // The workspace is part of the condition, so an account that another
  // workspace connected in the meantime can never be moved here.
  const updated = await prisma.instagramAccount.updateMany({ where: { instagramId, workspaceId }, data });
  if (updated.count === 0) {
    try {
      const isCreated = await prisma.$transaction(async (tx) => {
        // One at a time per workspace, so two parallel logins cannot both
        // find it empty and add an account each.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${workspaceId}))`;
        if ((await tx.instagramAccount.count({ where: { workspaceId } })) > 0) return false;
        await tx.instagramAccount.create({ data: { workspaceId, instagramId, ...data } });
        return true;
      });
      if (!isCreated) return { ok: false, reason: "one_per_account" };
    } catch (error) {
      if (isUniqueViolation(error)) return { ok: false, reason: "already_connected" };
      throw error;
    }
  }
  const { id: accountId } = await prisma.instagramAccount.findUniqueOrThrow({
    where: { instagramId },
    select: { id: true },
  });

  // An account (workspace) is named after its Instagram account, so the
  // switcher reads like ManyChat's: rename on the first connect only.
  if (isFirstConnect && identity.username) {
    await prisma.workspace.update({ where: { id: workspaceId }, data: { name: `@${identity.username}` } });
  }
  await audit({
    action: "instagram.connected",
    workspaceId,
    actorUserId: input.actorUserId,
    detail: { username: identity.username, webhookSubscribed, page: page.status },
  });
  return { ok: true, accountId, username: identity.username };
}
